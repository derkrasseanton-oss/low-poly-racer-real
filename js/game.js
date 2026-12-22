import * as THREE from 'three';
import { CONFIG, CAR_COLORS, CAR_TYPES, BIOMES, BOT_NAMES, QUALITY, LEGACY_CAR } from './config.js';
import { World } from './world.js';
import { generateLayout, sanitizeLayout } from './track.js';
import { Editor, loadSavedTracks, dataToLayout } from './editor.js';
import { mapLayout, mapById } from './maps.js';
import { Car, collideCars } from './car.js';
import { cleanLivery, DEFAULT_LIVERY, PATTERNS } from './kenney.js';
const HEXC = /^#[0-9a-f]{6}$/i;
const okColor = (c) => typeof c === 'string' && HEXC.test(c);
import { AIDriver } from './ai.js';
import { CameraRig, CAM_MODES } from './camera.js';
import { Input } from './input.js';
import { AudioFX } from './audio.js';
import { Net, netErrorText } from './net.js';
import { LobbyNet, lobbyErrorText } from './lobbynet.js';
import { IS_POKI } from './platform.js';
import { Poki } from './poki.js';
import { UI } from './ui.js';
import { ScreenFX } from './screenfx.js';
import { RNG, nextFrame, isTouchDevice, clamp, fmtTime, hashString } from './util.js';

const STORE = 'lowpolyracer-settings-v1';
const IDLE = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const TYPES = Object.keys(CAR_TYPES);
const RACE_STATES = new Set(['mpwait', 'countdown', 'race', 'post', 'results']);
const PRJ = {};

function defaultSettings() {
  return {
    name: `Driver${100 + Math.floor(Math.random() * 900)}`,
    carType: 'pickup',
    carColor: CAR_COLORS[1],
    livery: { ...DEFAULT_LIVERY },
    quality: 'auto', cam: 0, sound: true, volume: 0.7, autoGas: true, labels: true,
    touchLayout: 'stick', assist: null, vibrate: true, screenfx: true,
    race: { biome: 'autumn', time: 'day', weather: 'rain', laps: 3, bots: 5, seed: 1 + Math.floor(Math.random() * 99998), track: 'map', map: 'herbstallee' },
  };
}

export function loadSettings() {
  const d = defaultSettings();
  try {
    const s = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (s && typeof s === 'object') {
      const race = { ...d.race, ...(s.race || {}) };
      Object.assign(d, s);
      d.race = race;
    }
  } catch { /* kein Speicher verfügbar */ }
  try {
    const hd = window.claude && window.claude.hot && window.claude.hot.data;
    if (hd && hd.settings) Object.assign(d, hd.settings);
  } catch { /* egal */ }
  if (LEGACY_CAR[d.carType]) d.carType = LEGACY_CAR[d.carType];
  if (!CAR_TYPES[d.carType]) d.carType = 'pickup';
  if (d.v !== 2 && d.v !== 3) { d.cam = 0; d.touchLayout = 'stick'; } // neue Kenney-Kamera + Joystick als Standard
  if (d.v !== 3) { // fertige Strecken: einmal die Herbstallee vorauswählen
    d.v = 3;
    Object.assign(d.race, { track: 'map', map: 'herbstallee', biome: 'autumn', time: 'day', weather: 'rain' });
  }
  if (!d.race.track) d.race.track = d.race.custom ? 'custom' : 'seed';
  if (d.race.track === 'map' && !mapById(d.race.map)) d.race.map = 'herbstallee';
  if (!okColor(d.carColor)) d.carColor = CAR_COLORS[0];
  d.livery = cleanLivery(d.livery);
  if (IS_POKI && d.livery.finish === 3 && !(d.unlocked && d.unlocked.chrome)) d.livery.finish = 0; // chrome: rewarded ad
  if (d.race.damage == null) d.race.damage = 1;
  if (!BIOMES[d.race.biome]) d.race.biome = 'meadow';
  return d;
}

export function resolveQuality(q, touch) {
  if (q && q !== 'auto' && QUALITY[q]) return q;
  if (touch) {
    const strong = (window.devicePixelRatio || 1) >= 3 || (navigator.hardwareConcurrency || 4) >= 8;
    return strong ? 'medium' : 'low';
  }
  return 'high';
}

const clean = (s) => String(s || '').replace(/[<>]/g, '').trim().slice(0, 14) || 'Player';

/** short track name for lobby lists and results */
export function trackLabel(r) {
  const lm = r.track || (r.custom ? 'custom' : 'seed');
  if (lm === 'map' && mapById(r.map)) return mapById(r.map).name;
  if (lm === 'custom' && r.custom) return r.custom.name || 'Custom track';
  return r.seed ? `Random track ${r.seed}` : 'Kenney circuit';
}

/** 1st, 2nd, 3rd, 4th … */
function ordinal(n) {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th'}`;
}

export class Game {
  constructor(renderer, opts = {}) {
    this.renderer = renderer;
    this.msaa = !!opts.msaa;
    this.post = opts.post || null;
    this.camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.3, 2600);
    this.rig = new CameraRig(this.camera);
    this.settings = loadSettings();
    this.touch = isTouchDevice();
    this.quality = resolveQuality(this.settings.quality, this.touch);
    this.input = new Input();

    this.audio = new AudioFX();
    this.audio.enabled = this.settings.sound;
    this.audio.volume = this.settings.volume;
    this.net = IS_POKI ? new LobbyNet() : new Net();
    this.ui = new UI(this);
    this.screenfx = new ScreenFX();
    this.screenfx.setEnabled(this.settings.screenfx !== false);
    const $ = (id) => document.getElementById(id);
    this.input.bindTouch({ layer: $('touch'), pad: $('t-pad'), left: $('t-left'), right: $('t-right'), knob: $('t-knob'), gas: $('t-gas'), brake: $('t-brake'), drift: $('t-drift'), stick: $('t-stick'), sknob: $('t-sknob'), hint: $('t-hint') });
    this.applyControlSettings();
    this.rig.mode = this.settings.cam || 0;
    this.cars = [];
    this.player = null;
    this.world = null;
    this.state = 'boot';
    this.mode = 'attract';
    this.raceTime = 0;
    this.time = 0;
    this.myId = 0;
    this.laps = 3;
    this.results = new Map();
    this.netStates = new Map();
    this.lastImpact = 0;
    this.frame = 0;
    this.dynScale = 1;
    this.frameAcc = 0; this.frameN = 0;
    this.paused = false;
    this.netAcc = 0;
    this.onCarEvent = (car, type, data) => this.carEvent(car, type, data);
    Poki.onAd((on) => {
      this.audio.setAdMuted(on);
      this.input.blocked = on;
      this.input.keys.clear();
      if (this.mode === 'mp' && this.net.active && !this.net.isHost) this.net.send({ t: 'ad', on });
    });
    this.net.on('message', (m, from) => (this.net.isHost ? this.hostMsg(m, from) : this.clientMsg(m)));
    this.net.on('leave', (id) => this.hostLeave(id));
    this.net.on('hostLost', () => { if (this.mode === 'mp') { this.ui.toast('Lost connection to the host.', 4000); this.quitToMenu(); } });
    this.applyRendererQuality();
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.mode === 'solo' && (this.state === 'race' || this.state === 'countdown')) this.togglePause(true);
    });
    const unlock = () => this.audio.unlock();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    if (this.touch) document.body.classList.add('touch');
  }

  applyControlSettings() {
    const s = this.settings;
    this.input.setLayout(s.touchLayout);
    this.input.setAutoGas(s.autoGas !== false);
    this.input.assist = s.assist == null ? this.touch : !!s.assist;
  }

  vibrate(ms) {
    if (!this.touch || this.settings.vibrate === false || !navigator.vibrate) return;
    try { navigator.vibrate(ms); } catch { /* egal */ }
  }

  saveSettings() {
    try { localStorage.setItem(STORE, JSON.stringify(this.settings)); } catch { /* egal */ }
  }

  // ------------------------------------------------------------ Grafik
  applyRendererQuality() {
    const q = QUALITY[this.quality];
    this.basePR = Math.min(window.devicePixelRatio || 1, q.pixelRatio);
    this.dynScale = 1;
    this.renderer.shadowMap.enabled = q.shadows;
    const st = q.hq ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    if (this.renderer.shadowMap.type !== st) {
      this.renderer.shadowMap.type = st;
      this.renderer.shadowMap.needsUpdate = true;
      if (this.world) this.world.scene.traverse((o) => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
    }
    this.usePost = !!(q.post && this.post);
    this.resize();
  }

  applyQuality() {
    this.quality = resolveQuality(this.settings.quality, this.touch);
    this.applyRendererQuality();
    this.ui.toast('Graphics settings fully apply from the next race.');
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const pr = this.basePR * this.dynScale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.post) { this.post.setPixelRatio(pr); this.post.setSize(w, h); }
  }

  perf(dt) {
    this.frameAcc += dt; this.frameN++;
    if (this.frameAcc < 2.5) return;
    const avg = this.frameAcc / this.frameN;
    this.frameAcc = 0; this.frameN = 0;
    if (this.paused || this.state === 'boot') return;
    let ch = false;
    if (avg > 1 / 40 && this.dynScale > 0.55) { this.dynScale = Math.max(0.55, this.dynScale - 0.12); ch = true; }
    else if (avg < 1 / 56 && this.dynScale < 1) { this.dynScale = Math.min(1, this.dynScale + 0.08); ch = true; }
    if (ch) this.resize();
    this.fps = Math.round(1 / avg);
  }

  // ------------------------------------------------------------ Welt + Autos
  /** baut eine Welt; gibt false zurück, wenn inzwischen ein neuerer Ladevorgang gestartet wurde */
  async loadWorld(settings, layout, text) {
    const seq = this.loadSeq = (this.loadSeq || 0) + 1;
    this.ui.showLoading(text || 'Building track …');
    await nextFrame();
    if (seq !== this.loadSeq) return false;
    this.clearCars();
    if (this.world) { this.world.dispose(); this.world = null; }
    this.applyRendererQuality();
    const world = new World(this.renderer, { settings, layout, quality: this.quality, msaa: this.msaa });
    await world.build((p) => { if (seq === this.loadSeq) this.ui.setLoading(0.05 + p * 0.85); });
    if (seq !== this.loadSeq) { world.dispose(); return false; }   // überholt (z. B. Rennstart während der Menü-Hintergrund lädt)
    if (this.world) { this.world.dispose(); }
    this.world = world;
    this.ui.setMinimapTrack(world.track);
    this.screenfx.setWeather(world, this.quality);
    this.gripSpeed = Math.sqrt(world.grip);
    if (this.post) this.post.setScene(world.scene, this.camera);
    this.ui.setLoading(0.95, 'Preparing shaders …');
    await nextFrame();
    try {
      if (this.renderer.compileAsync) {
        await Promise.race([this.renderer.compileAsync(world.scene, this.camera), new Promise((r) => setTimeout(r, 5000))]);
      }
    } catch { /* egal */ }
    if (seq !== this.loadSeq) return false;
    this.ui.setLoading(1);
    this.ui.hideLoading();
    this.rig.snap();
    return true;
  }

  clearCars() {
    for (const c of this.cars) {
      if (c.root.parent) c.root.parent.remove(c.root);
      c.dispose();
    }
    this.cars = [];
    this.player = null;
  }

  /** zufällige, aber feste Lackierung für KI-Fahrer */
  botLivery(id) {
    const h = hashString(`bot-livery-${id}`) >>> 0;
    return cleanLivery({ color2: ['#ffffff', '#15171a', '#ffcf1a', '#e8322e', '#2f6fb8'][h % 5], pattern: (h >>> 3) % PATTERNS.length, finish: (h >>> 6) % 3, number: 2 + ((h >>> 9) % 97) });
  }

  spawnCars(entries) {
    const w = this.world, tr = w.track;
    for (const e of entries) {
      const car = new Car({
        id: e.id, name: e.name, type: e.type, color: e.color, damage: this.damageMode || 0,
        livery: e.livery ? cleanLivery(e.livery) : (e.kind === 'bot' || e.id >= 100) ? this.botLivery(e.id) : null,
        isLocal: e.kind === 'local', isBot: e.kind === 'bot', isRemote: e.kind === 'remote',
      });
      const g = tr.gridSlot(e.slot);
      car.placeAt(g.x, g.z, g.y, g.h);
      car.s = g.s;
      car.lap = -1;
      car.raceDist = -tr.length + g.s;
      car.tx = Math.sin(g.h); car.tz = Math.cos(g.h);
      if (e.kind === 'bot') {
        const skill = 0.87 + (hashString(`${e.id}-${tr.layout.seed}`) % 1000) / 1000 * 0.1;
        car.ai = new AIDriver(hashString(`${e.id}`) + tr.layout.seed, skill);
      }
      if (e.kind === 'local') car.ai = new AIDriver(4242, 0.9);
      w.scene.add(car.root);
      car.gripMul = w.grip;
      if (w.lightsOn || w.carLights) car.addNightLights(e.kind === 'local', w);
      else car.addDayLights();
      car.updateVisual(0, w, false);
      this.cars.push(car);
    }
    this.player = this.cars.find((c) => c.isLocal) || null;
    this.audio.setEngine(this.player && this.player.stats.bike ? 'moto' : 'truck');
    this.applyLabels();
  }

  applyLabels() {
    for (const c of this.cars) c.setLabel(this.settings.labels && !c.isLocal && this.mode !== 'attract');
  }

  carById(id) { return this.cars.find((c) => c.id === id); }

  pickBotEntries(count, used, startSlot, idBase = 100) {
    const out = [];
    const colors = CAR_COLORS.filter((c) => !used.includes(c));
    const rng = new RNG(Math.floor(Math.random() * 1e9));
    const names = BOT_NAMES.slice().sort(() => rng.next() - 0.5);
    for (let k = 0; k < count; k++) {
      out.push({
        id: idBase + k, name: names[k % names.length], type: TYPES[(k + 1) % TYPES.length],
        color: colors.length ? colors[k % colors.length] : CAR_COLORS[k % CAR_COLORS.length], kind: 'bot', slot: startSlot + k,
      });
    }
    return out;
  }

  // ------------------------------------------------------------ Menü-Hintergrund
  async startAttract() {
    Poki.gameplayStop();
    this.mode = 'attract';
    this.paused = false;
    this.screenfx.show(false);
    this.input.setTouchEnabled(false);
    this.ui.hidePause(); this.ui.hideResults();
    const keys = Object.keys(BIOMES);
    const r = Math.random;
    const s = {
      biome: keys[Math.floor(r() * keys.length)],
      time: r() < 0.62 ? 'day' : r() < 0.8 ? 'sunset' : 'night',
      weather: 'clear', laps: 99, bots: 6, seed: 1 + Math.floor(r() * 99998),
    };
    const wr = r();
    if (s.biome === 'winter') s.weather = wr < 0.35 ? 'snow' : wr < 0.5 ? 'blizzard' : 'clear';
    else s.weather = wr < 0.62 ? 'clear' : wr < 0.74 ? 'rain' : wr < 0.84 ? 'storm' : wr < 0.92 ? 'fog' : 'clear';
    const layout = generateLayout(s.seed);
    if (!(await this.loadWorld(s, layout, 'Generating world …'))) return;
    this.laps = 999;
    this.damageMode = 0;
    this.raceTime = 0;
    this.results = new Map();
    const entries = this.pickBotEntries(6, [], 0);
    this.spawnCars(entries);
    this.state = 'attract';
    this.camTarget = 0;
    this.camSwitch = 9;
    this.rig.snap();
    this.ui.showMenu(this.net.active && this.lobby ? 'p-lobby' : 'p-main');
    if (this.pendingRoom && !this.net.active) {
      const code = this.pendingRoom;
      this.pendingRoom = null;
      this.ui.go('p-mp');
      document.getElementById('in-code').value = code;
      this.joinRoom(code);
    }
  }

  onCarChanged() {
    if (this.mode === 'mp' && this.net.active) {
      const msg = { t: 'car', name: this.settings.name, type: this.settings.carType, color: this.settings.carColor, livery: this.settings.livery };
      if (this.net.isHost) {
        const p = this.lobby && this.lobby.players.find((x) => x.id === 0);
        if (p) { p.name = clean(msg.name); p.type = msg.type; p.color = msg.color; p.livery = cleanLivery(msg.livery); this.broadcastLobby(); }
      } else this.net.send(msg);
    }
  }

  // ------------------------------------------------------------ Einzelspieler
  /** Layout für Renneinstellungen: eigene Strecke oder generiert */
  layoutFor(r) {
    const mode = r.track || (r.custom ? 'custom' : 'seed');
    if (mode === 'map') {
      const L = mapLayout(r.map);
      if (L) return L;
    }
    if (mode === 'custom' && r.custom && r.custom.layout) {
      const L = sanitizeLayout(r.custom.layout);
      if (L) return L;
    }
    return generateLayout(r.seed);
  }

  /** Gespeicherte Strecke neu einlesen, falls sie im Editor geändert wurde */
  refreshCustom(r) {
    if ((r.track && r.track !== 'custom') || !r.custom || !r.custom.id) return r;
    const t = loadSavedTracks().find((x) => x.id === r.custom.id);
    if (!t) return r;
    const res = dataToLayout(t.data);
    if (res.layout) r.custom = { id: t.id, name: t.name, layout: res.layout };
    return r;
  }

  async startSolo() {
    this.testing = false;
    await Poki.commercialBreak();
    const r = this.refreshCustom(this.settings.race);
    this.mode = 'solo';
    this.myId = 0;
    this.laps = r.laps;
    this.damageMode = r.damage ?? 1;
    this.lastSolo = { ...r };
    this.ui.hideMenu();
    const layout = this.layoutFor(r);
    if (!(await this.loadWorld(r, layout, 'Building track …'))) return;
    this.spawnSolo();
    this.beginCountdown();
  }

  spawnSolo() {
    const r = this.lastSolo || this.settings.race;
    const total = 1 + r.bots;
    const playerSlot = Math.min(total - 1, Math.floor(total / 2));
    const bots = this.pickBotEntries(r.bots, [this.settings.carColor], 0);
    let slot = 0;
    for (const b of bots) { if (slot === playerSlot) slot++; b.slot = slot++; }
    const me = { id: 0, name: this.settings.name, type: this.settings.carType, color: this.settings.carColor, livery: this.settings.livery, kind: 'local', slot: playerSlot };
    this.spawnCars([me, ...bots]);
  }

  async restartSolo() {
    if (this.mode !== 'solo' || !this.world) return;
    this.ui.hidePause(); this.ui.hideResults();
    if (!this.testing && Poki.active) { this.paused = true; await Poki.commercialBreak(); }
    if (this.mode !== 'solo' || !this.world) return;
    this.paused = false;
    this.ui.hideResults();
    this.clearCars();
    this.world.skids.count = 0; this.world.skids.head = 0; this.world.skids.geo.setDrawRange(0, 0);
    this.spawnSolo();
    this.beginCountdown();
  }

  // ------------------------------------------------------------ Countdown / Rennen
  beginCountdown() {
    Poki.gameplayStart();
    this.state = 'countdown';
    this.countT = 3.25;
    this.lastCount = 4;
    this.raceTime = 0;
    this.results = new Map();
    this.firstHumanFinish = null;
    this.paused = false;
    this.world.setStartLights(0);
    this.ui.hideMenu();
    this.ui.hidePause();
    this.ui.hideResults();
    this.ui.showHUD(true);
    this.ui.showTouch(this.touch);
    this.input.setTouchEnabled(this.touch);
    this.screenfx.show(true);
    this.ui.countdown('');
    this.rig.snap();
    if (this.touch && window.innerHeight > window.innerWidth) this.ui.toast('Tip: driving is easier in landscape mode.', 3500);
  }

  updateCountdown(dt) {
    this.countT -= dt;
    const n = Math.ceil(this.countT);
    if (n !== this.lastCount && n >= 1 && n <= 3) {
      this.lastCount = n;
      this.ui.countdown(String(n));
      this.audio.beep(440, 0.16);
      this.world.setStartLights(4 - n);
    }
    if (this.countT <= 0) {
      this.state = 'race';
      this.ui.countdown('GO!', true);
      this.audio.beep(880, 0.45, 0.22);
      this.world.setStartLights(4);
      setTimeout(() => { if (this.state === 'race') this.ui.countdown(''); }, 900);
    }
  }

  carEvent(car, type, data) {
    if (this.mode === 'attract') return;
    if (type === 'lap' && car === this.player && !car.finished) {
      if (this.laps > 1 && car.lap === this.laps - 1) this.ui.flash('FINAL LAP!', 'last', 1800);
      else if (data.best && car.lapTimes.length > 1) this.ui.flash(`BEST LAP ${fmtTime(data.time)}`, 'best', 1800);
    }
    if (type === 'finish') this.carFinished(car);
  }

  carFinished(car) {
    if (!this.results.has(car.id)) {
      this.results.set(car.id, { id: car.id, name: car.name, color: car.color, time: car.finishTime, best: car.bestLap });
    }
    if (car === this.player) {
      const place = this.ranking().indexOf(car) + 1;
      this.state = 'post';
      this.ui.flash(`FINISH! ${ordinal(place)} place`, 'finish', 3800);
      this.audio.fanfare();
      this.confetti(car);
      this.vibrate([60, 40, 60, 40, 120]);
      if (this.mode === 'mp' && !this.net.isHost) this.net.send({ t: 'fin', time: car.finishTime, best: isFinite(car.bestLap) ? car.bestLap : null });
      if (this.mode === 'solo') setTimeout(() => { if (this.mode === 'solo' && this.state === 'post') this.showSoloResults(); }, 3600);
      if (this.mode === 'mp' && !this.net.isHost) {
        setTimeout(() => {
          if (this.mode === 'mp' && this.state === 'post') {
            this.state = 'results';
            this.ui.showResults(this.mpRows || this.localRows(), { title: `${ordinal(place)} place`, status: 'Waiting for the other drivers …', mpClient: true });
          }
        }, 3600);
      }
    }
    if (this.mode === 'mp' && this.net.isHost) {
      const human = car.id < 100;
      if (human && this.firstHumanFinish == null) this.firstHumanFinish = this.raceTime;
      this.hostResultsChanged();
    }
  }

  confetti(car) {
    const w = this.world;
    const cols = [[1, 0.3, 0.3], [1, 0.85, 0.2], [0.3, 0.6, 1], [0.3, 0.95, 0.5], [1, 1, 1], [0.9, 0.4, 1]];
    for (let i = 0; i < 160; i++) {
      const c = cols[i % cols.length];
      w.confetti.spawn(car.x + (Math.random() - 0.5) * 3, car.y + 2.5 + Math.random() * 2, car.z + (Math.random() - 0.5) * 3,
        (Math.random() - 0.5) * 8, 4 + Math.random() * 5, (Math.random() - 0.5) * 8, 2.5 + Math.random() * 1.5, 1.2, 1.2, c[0], c[1], c[2], 1, (Math.random() - 0.5) * 12);
    }
  }

  ranking() {
    const fin = (c) => {
      const r = this.results.get(c.id);
      if (r && r.time != null) return r.time;
      if (c.finished) return c.finishTime;
      return null;
    };
    return this.cars.slice().sort((a, b) => {
      const fa = fin(a), fb = fin(b);
      if (fa != null && fb != null) return fa - fb;
      if (fa != null) return -1;
      if (fb != null) return 1;
      return b.raceDist - a.raceDist;
    });
  }

  localRows() {
    const L = this.world.track.length, T = Math.max(1, this.raceTime);
    return this.ranking().map((c) => {
      const r = this.results.get(c.id);
      let est = null;
      if (!r && c.isBot) {
        const avg = Math.max(6, c.raceDist / T);
        est = this.raceTime + Math.max(0, this.laps * L - c.raceDist) / avg;
      }
      return { id: c.id, name: c.name, color: c.color, time: r ? r.time : null, best: r ? r.best : c.bestLap, est };
    });
  }

  showSoloResults() {
    Poki.gameplayStop();
    this.state = 'results';
    const rows = this.localRows();
    const finishedOrEst = rows.slice().sort((a, b) => (a.time ?? a.est ?? 1e9) - (b.time ?? b.est ?? 1e9));
    const place = finishedOrEst.findIndex((r) => r.id === this.myId) + 1;
    const best = this.player && isFinite(this.player.bestLap) ? ` · Best lap ${fmtTime(this.player.bestLap)}` : '';
    const ls = this.lastSolo;
    const lm = (ls.track || (ls.custom ? 'custom' : 'seed'));
    const tname = lm === 'map' && mapById(ls.map) ? `“${mapById(ls.map).name}”` : lm === 'custom' && ls.custom ? `“${ls.custom.name}”` : ls.seed ? `Track no. ${ls.seed}` : 'Kenney original circuit';
    this.ui.showResults(finishedOrEst, { title: place === 1 ? 'Victory! 1st place' : `${ordinal(place)} place of ${rows.length}`, status: `${tname}${best}`, again: 'Again', editor: this.testing });
  }

  resultsAgain() {
    if (this.mode === 'solo') this.restartSolo();
    else if (this.mode === 'mp' && this.net.isHost) this.backToLobby();
  }

  async quitToMenu() {
    const fromRace = this.mode === 'solo' || this.mode === 'mp';
    this.testing = false;
    this.ui.hidePause(); this.ui.hideResults();
    this.ui.countdown('');
    if (this.mode === 'mp') this.leaveRoom(true);
    Poki.gameplayStop();
    if (fromRace && Poki.active) {
      this.state = 'loading'; this.paused = false;
      this.ui.showHUD(false); this.ui.showTouch(false); this.screenfx.show(false); this.input.setTouchEnabled(false);
      await Poki.commercialBreak();
    }
    await this.startAttract();
  }

  // ------------------------------------------------------------ Strecken-Editor
  openEditor(entry) {
    if (!this.editor) this.editor = new Editor(this);
    this.paused = false;
    this.ui.hideMenu(); this.ui.hidePause(); this.ui.hideResults(); this.ui.countdown('');
    this.ui.showHUD(false); this.ui.showTouch(false);
    this.input.setTouchEnabled(false);
    this.screenfx.show(false);
    this.state = 'editor';
    Poki.gameplayStart();
    if (entry && entry.data) {
      this.editor.open(Object.assign({}, JSON.parse(JSON.stringify(entry.data))));
      this.editor.currentId = entry.id || null;
      this.editor.frame();
    } else this.editor.open();
  }

  async closeEditor() {
    this.testing = false;
    Poki.gameplayStop();
    if (this.mode === 'attract' && this.world) {
      this.state = 'attract';
      this.rig.snap();
      this.ui.showMenu('p-main');
    } else await this.startAttract();
  }

  /** Probefahrt aus dem Editor */
  async testTrack(layout, world, name) {
    this.testing = true;
    const base = this.settings.race;
    const r = { ...base, ...world, laps: Math.min(base.laps, 3), track: 'custom', custom: { id: 'test', name, layout } };
    if (r.biome === 'winter' && (r.weather === 'rain' || r.weather === 'storm')) r.weather = 'snow';
    this.mode = 'solo';
    this.myId = 0;
    this.laps = r.laps;
    this.damageMode = r.damage ?? 1;
    this.lastSolo = r;
    this.state = 'loading';
    if (!(await this.loadWorld(r, layout, 'Building test track …'))) return;
    if (!this.testing) return;
    this.spawnSolo();
    this.beginCountdown();
    this.ui.flash('TEST DRIVE', '', 1200);
  }

  backToEditor() {
    this.paused = false;
    this.clearCars();
    this.openEditor();
  }

  togglePause(force) {
    const on = force ?? !(this.paused || this.pauseOverlay);
    if (this.mode === 'mp') {
      this.pauseOverlay = on;
      if (on) this.ui.showPause(true); else this.ui.hidePause();
      if (on) Poki.gameplayStop(); else if (this.state === 'race' || this.state === 'countdown') Poki.gameplayStart();
      return;
    }
    if (this.mode !== 'solo') return;
    this.paused = on;
    if (on) Poki.gameplayStop(); else Poki.gameplayStart();
    if (on) this.ui.showPause(false, this.testing); else this.ui.hidePause();
  }

  cycleCamera() {
    this.rig.mode = (this.rig.mode + 1) % CAM_MODES.length;
    this.settings.cam = this.rig.mode;
    this.saveSettings();
    this.ui.flash(`Camera: ${CAM_MODES[this.rig.mode].name}`, '', 900);
    this.ui.updatePauseButtons();
  }

  toggleFullscreen() {
    const d = document;
    if (!d.fullscreenElement) {
      d.documentElement.requestFullscreen().then(() => {
        if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {});
      }).catch(() => this.ui.toast('Fullscreen is not supported here.'));
    } else d.exitFullscreen().catch(() => {});
  }

  // ------------------------------------------------------------ Multiplayer: Host
  netAvailable() {
    if (this.net.constructor.available()) return true;
    document.getElementById('mp-status').textContent = IS_POKI
      ? 'Multiplayer is not available in this browser (WebRTC is blocked).'
      : 'Multiplayer is not available here (WebRTC is blocked). It works on GitHub Pages.';
    return false;
  }

  netError(e) {
    return IS_POKI ? lobbyErrorText(e) : netErrorText(e) + this.previewHint();
  }

  /** what the lobby list shows about my room */
  lobbyInfo() {
    const L = this.lobby;
    const r = L ? L.settings : this.settings.race;
    return { n: clean(this.settings.name), tr: trackLabel(r), st: L && L.state !== 'lobby' ? 'racing' : 'lobby' };
  }

  pushLobbyInfo() {
    if (this.net.isHost && this.net.setInfo) this.net.setInfo(this.lobbyInfo());
  }

  async hostRoom(opts = {}) {
    const st = document.getElementById('mp-status');
    if (this.netBusy || !this.netAvailable()) return;
    st.textContent = 'Creating room …';
    this.netBusy = true;
    try {
      await this.net.host({ public: opts.public !== false, info: this.lobbyInfo() });
    } catch (e) {
      st.textContent = this.netError(e);
      return;
    } finally { this.netBusy = false; }
    this.enterHostLobby();
  }

  /** open lobbies: join one, or create a public room */
  async quickPlay() {
    const st = document.getElementById('mp-status');
    if (this.netBusy || !this.netAvailable() || !this.net.quick) return;
    st.textContent = 'Looking for an open room …';
    this.netBusy = true;
    let res;
    try {
      res = await this.net.quick(this.lobbyInfo());
    } catch (e) {
      st.textContent = this.netError(e);
      return;
    } finally { this.netBusy = false; }
    if (res.created) { this.enterHostLobby(); this.ui.toast('No open room found – you are hosting a new public room.', 3500); } else this.enterClientLobby();
  }

  enterHostLobby() {
    this.mode = 'mp';
    this.myId = 0;
    this.lobby = {
      state: 'lobby',
      players: [{ id: 0, name: this.settings.name, type: this.settings.carType, color: this.settings.carColor, livery: this.settings.livery }],
      settings: { ...this.settings.race },
    };
    this.raceId = 0;
    this.ui.showLobby();
    this.pushLobbyInfo();
    if (!IS_POKI) this.ui.toast(`Room ${this.net.code} created`);
  }

  previewHint() {
    let framed = false;
    try { framed = window.self !== window.top; } catch { framed = true; }
    return framed ? ' Note: multiplayer is often blocked in embedded previews – it works on GitHub Pages.' : '';
  }

  broadcastLobby() {
    if (!this.net.isHost || !this.lobby) return;
    this.net.broadcast({ t: 'lobby', lobby: this.lobby });
    this.pushLobbyInfo();
    if (this.ui.panel === 'p-lobby') this.ui.renderLobby();
  }

  hostSetSettings(r) {
    if (!this.net.isHost || !this.lobby) return;
    this.lobby.settings = { ...r };
    this.settings.race = { ...r };
    this.saveSettings();
    this.net.broadcast({ t: 'lobby', lobby: this.lobby });
    this.pushLobbyInfo();
  }

  hostMsg(m, id) {
    switch (m.t) {
      case 'hello': {
        if (m.v !== CONFIG.PROTOCOL) { this.net.sendTo(id, { t: 'reject', reason: 'Different game version – please reload the page.' }); return; }
        const p = { id, name: clean(m.name), type: CAR_TYPES[m.type] ? m.type : 'pickup', color: okColor(m.color) ? m.color : CAR_COLORS[id % CAR_COLORS.length], livery: cleanLivery(m.livery) };
        const i = this.lobby.players.findIndex((x) => x.id === id);
        if (i >= 0) this.lobby.players[i] = p; else this.lobby.players.push(p);
        this.net.sendTo(id, { t: 'welcome', id });
        this.broadcastLobby();
        this.ui.toast(`${p.name} joined`);
        break;
      }
      case 'car': {
        const p = this.lobby.players.find((x) => x.id === id);
        if (p) {
          p.name = clean(m.name);
          if (CAR_TYPES[m.type]) p.type = m.type;
          if (okColor(m.color)) p.color = m.color;
          p.livery = cleanLivery(m.livery);
          this.broadcastLobby();
        }
        break;
      }
      case 's': {
        if (!Array.isArray(m.c) || m.c.length < 11) return;
        m.c[0] = id;
        this.netStates.set(id, m.c);
        const car = this.carById(id);
        if (car && car.isRemote) car.pushSnap(m.c, performance.now());
        break;
      }
      case 'loaded':
        if (m.raceId === this.raceId) { this.loadedSet.add(id); this.checkAllLoaded(); }
        break;
      case 'fin': {
        const car = this.carById(id);
        if (!this.results.has(id) && typeof m.time === 'number') {
          this.results.set(id, { id, name: car ? car.name : '?', color: car ? car.color : '#888', time: m.time, best: typeof m.best === 'number' ? m.best : null });
          if (this.firstHumanFinish == null) this.firstHumanFinish = this.raceTime;
          this.hostResultsChanged();
        }
        break;
      }
      case 'ping': this.net.sendTo(id, { t: 'pong', ts: m.ts }); break;
      case 'ad':
        if (m.on) (this.adWait ||= new Set()).add(id); else if (this.adWait) this.adWait.delete(id);
        break;
      default: break;
    }
  }

  hostLeave(id) {
    if (!this.net.isHost || !this.lobby) return;
    const p = this.lobby.players.find((x) => x.id === id);
    this.lobby.players = this.lobby.players.filter((x) => x.id !== id);
    this.netStates.delete(id);
    if (this.adWait) this.adWait.delete(id);
    const car = this.carById(id);
    if (car) {
      if (car.root.parent) car.root.parent.remove(car.root);
      car.dispose();
      this.cars = this.cars.filter((c) => c !== car);
      this.net.broadcast({ t: 'left', id });
    }
    if (p) this.ui.toast(`${p.name} left the room`);
    this.broadcastLobby();
    if (this.state === 'mpwait') this.checkAllLoaded();
    if (RACE_STATES.has(this.state)) this.hostResultsChanged();
  }

  async hostStartRace() {
    const L = this.lobby;
    if (!this.net.isHost || !L || this.starting) return;
    this.starting = true;
    const r = this.refreshCustom({ ...L.settings });
    if (r.track === 'custom' && !(r.custom && r.custom.layout)) { this.ui.toast('Choose a track first.', 3000); this.starting = false; return; }
    if (r.custom) { L.settings = { ...r }; }
    const layout = this.layoutFor(r);
    const entries = [];
    let slot = 0;
    for (const p of L.players) entries.push({ id: p.id, name: p.name, type: p.type, color: p.color, livery: p.livery || null, slot: slot++ });
    const botN = Math.max(0, Math.min(r.bots, 12 - entries.length));
    for (const b of this.pickBotEntries(botN, L.players.map((p) => p.color), slot)) entries.push({ id: b.id, name: b.name, type: b.type, color: b.color, slot: b.slot });
    L.state = 'racing';
    this.loadWaits = 0;
    this.raceId++;
    this.loadedSet = new Set([0]);
    this.netStates.clear();
    this.net.broadcast({ t: 'lobby', lobby: L });
    this.pushLobbyInfo();
    this.net.broadcast({ t: 'start', raceId: this.raceId, settings: r, layout, grid: entries });
    await this.startMpRace(r, layout, entries);
    this.starting = false;
    clearTimeout(this.loadTimeout);
    this.loadTimeout = setTimeout(() => this.checkAllLoaded(true), 25000);
    this.checkAllLoaded();
  }

  checkAllLoaded(force = false) {
    if (!this.net.isHost || this.state !== 'mpwait') return;
    const all = this.lobby.players.every((p) => this.loadedSet.has(p.id));
    // somebody is still watching an ad: give them a little longer (Poki)
    if (!all && force && this.adWait && this.adWait.size && (this.loadWaits = (this.loadWaits || 0) + 1) <= 2) {
      clearTimeout(this.loadTimeout);
      this.loadTimeout = setTimeout(() => this.checkAllLoaded(true), 20000);
      return;
    }
    if (all || force) {
      clearTimeout(this.loadTimeout);
      this.net.broadcast({ t: 'go', raceId: this.raceId });
      this.beginCountdown();
    }
  }

  hostResultsChanged() {
    if (!this.net.isHost) return;
    const rows = this.mpFinalRows(false);
    this.mpRows = rows;
    this.net.broadcast({ t: 'res', rows });
    if (this.state === 'results' && this.mpEnded) return;
    const humans = this.lobby.players.map((p) => p.id);
    const allDone = humans.every((id) => this.results.has(id));
    if (allDone && humans.length) this.endMpRace();
  }

  mpFinalRows(final) {
    const L = this.world ? this.world.track.length : 1, T = Math.max(1, this.raceTime);
    return this.ranking().map((c) => {
      const r = this.results.get(c.id);
      let est = null;
      if (!r && c.isBot && final) est = this.raceTime + Math.max(0, this.laps * L - c.raceDist) / Math.max(6, c.raceDist / T);
      return { id: c.id, name: c.name, color: c.color, time: r ? r.time : null, best: r ? r.best : (c.isRemote ? null : c.bestLap), est };
    });
  }

  endMpRace() {
    if (this.mpEnded) return;
    this.mpEnded = true;
    const rows = this.mpFinalRows(true).sort((a, b) => (a.time ?? a.est ?? 1e9) - (b.time ?? b.est ?? 1e9));
    this.mpRows = rows;
    this.net.broadcast({ t: 'end', rows });
    this.lobby.state = 'results';
    this.showMpResults(rows, true);
    this.pushLobbyInfo();
    this.mpAdBreak();
  }

  /** ad on the final results screen; the race is over for everybody */
  mpAdBreak() {
    if (!Poki.active) return;
    setTimeout(() => { if (this.mode === 'mp' && this.state === 'results') Poki.commercialBreak(); }, 1800);
  }

  showMpResults(rows, final) {
    Poki.gameplayStop();
    this.state = 'results';
    const place = rows.findIndex((r) => r.id === this.myId) + 1;
    const host = this.net.isHost;
    this.ui.showResults(rows, {
      title: place ? `${ordinal(place)} place of ${rows.length}` : 'Results',
      status: final ? (host ? 'Start a new race from the lobby.' : 'Waiting for the host …') : 'Waiting for the other drivers …',
      again: 'To lobby', mpClient: !host,
    });
  }

  backToLobby() {
    if (!this.net.isHost || !this.lobby) return;
    Poki.gameplayStop();
    this.lobby.state = 'lobby';
    this.mpEnded = false;
    this.ui.hideResults();
    this.state = 'lobbyIdle';
    this.ui.showHUD(false); this.ui.showTouch(false); this.screenfx.show(false); this.input.setTouchEnabled(false);
    this.ui.showLobby();
    this.broadcastLobby();
  }

  // ------------------------------------------------------------ Multiplayer: Client
  async joinRoom(code) {
    const st = document.getElementById('mp-status');
    code = (code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length < 4) { st.textContent = 'Please enter the room code.'; return; }
    if (this.netBusy || !this.netAvailable()) return;
    st.textContent = `Connecting to room ${code} …`;
    this.netBusy = true;
    try {
      await this.net.join(code);
    } catch (e) {
      st.textContent = this.netError(e);
      return;
    } finally { this.netBusy = false; }
    this.enterClientLobby();
  }

  enterClientLobby() {
    this.mode = 'mp';
    this.myId = -1;
    this.lobby = { state: 'lobby', players: [], settings: { ...this.settings.race } };
    this.net.send({ t: 'hello', v: CONFIG.PROTOCOL, name: this.settings.name, type: this.settings.carType, color: this.settings.carColor, livery: this.settings.livery });
    this.ui.showLobby();
    try { history.replaceState(null, '', location.pathname); } catch { /* egal */ }
  }

  async clientMsg(m) {
    switch (m.t) {
      case 'welcome': this.myId = m.id; this.ui.renderLobby(); break;
      case 'reject': this.ui.toast(m.reason || 'Join request declined.', 4500); this.leaveRoom(); this.ui.go('p-mp'); break;
      case 'lobby': {
        const was = this.lobby && this.lobby.state;
        this.lobby = m.lobby;
        if (m.lobby.state === 'lobby' && (RACE_STATES.has(this.state) || was === 'results')) {
          Poki.gameplayStop();
          this.ui.hideResults(); this.ui.showHUD(false); this.ui.showTouch(false); this.screenfx.show(false); this.input.setTouchEnabled(false);
          this.state = 'lobbyIdle';
          this.ui.showLobby();
        } else if (this.ui.panel === 'p-lobby' && document.getElementById('menu').classList.contains('show')) this.ui.renderLobby();
        break;
      }
      case 'start': {
        this.raceId = m.raceId;
        this.goPending = false;
        this.mpEnded = false;
        this.mpRows = null;
        const lay = m.layout && m.layout.custom ? sanitizeLayout(m.layout) : m.layout;
        if (!lay || !Array.isArray(lay.cells)) { this.ui.toast('The host\'s track is invalid.', 4000); return; }
        let ok = false;
        try { ok = await this.startMpRace(m.settings, lay, m.grid); } catch (e) { console.error(e); }
        if (m.raceId !== this.raceId) break;          // inzwischen schon ein neues Rennen
        if (!ok) { this.ui.hideLoading(); this.ui.toast('The track could not be loaded.', 4500); this.ui.showLobby(); break; }
        await Poki.adDone();
        if (m.raceId !== this.raceId) break;
        this.net.send({ t: 'loaded', raceId: m.raceId });
        if (this.goPending) this.beginCountdown();
        break;
      }
      case 'go':
        if (m.raceId !== this.raceId) return;
        if (this.state === 'mpwait') this.beginCountdown(); else this.goPending = true;
        break;
      case 'S': {
        if (!Array.isArray(m.c)) return;
        const now = performance.now();
        for (const a of m.c) {
          if (!Array.isArray(a) || a[0] === this.myId) continue;
          const car = this.carById(a[0]);
          if (car && car.isRemote) car.pushSnap(a, now);
        }
        break;
      }
      case 'res':
        this.mpRows = m.rows;
        for (const r of m.rows) if (r.time != null && !this.results.has(r.id)) this.results.set(r.id, r);
        break;
      case 'end':
        this.mpRows = m.rows;
        this.mpEnded = true;
        this.showMpResults(m.rows, true);
        this.mpAdBreak();
        break;
      case 'left': {
        const car = this.carById(m.id);
        if (car) {
          if (car.root.parent) car.root.parent.remove(car.root);
          car.dispose();
          this.cars = this.cars.filter((c) => c !== car);
        }
        break;
      }
      default: break;
    }
  }

  async startMpRace(r, layout, entries) {
    this.mode = 'mp';
    this.laps = r.laps;
    this.damageMode = Math.max(0, Math.min(2, r.damage ?? 1));
    this.ui.hideMenu();
    this.ui.hideResults();
    this.results = new Map();
    this.mpEnded = false;
    if (!(await this.loadWorld(r, layout, 'Building track …'))) return false;
    const host = this.net.isHost;
    const es = entries.map((e) => ({ ...e, kind: e.id === this.myId ? 'local' : (e.id >= 100 && host ? 'bot' : 'remote') }));
    this.spawnCars(es);
    this.state = 'mpwait';
    this.ui.showHUD(true);
    this.ui.showTouch(this.touch);
    this.input.setTouchEnabled(this.touch);
    this.screenfx.show(true);
    this.ui.flash('Waiting for all players …', '', 20000);
    return true;
  }

  leaveRoom(silent) {
    Poki.gameplayStop();
    this.net.close();
    this.lobby = null;
    this.netStates.clear();
    this.mpEnded = false;
    if (!silent) {
      this.mode = 'attract';
      this.ui.go('p-main');
    }
  }

  netTick(dt) {
    if (this.mode !== 'mp' || !this.net.active) return;
    if (!RACE_STATES.has(this.state)) return;
    this.netAcc += dt;
    if (this.netAcc < 1 / CONFIG.NET_HZ) return;
    this.netAcc = 0;
    if (this.net.isHost) {
      const list = [];
      for (const c of this.cars) if (!c.isRemote) list.push(c.netState());
      for (const arr of this.netStates.values()) list.push(arr);
      this.net.broadcast({ t: 'S', c: list });
      if (this.firstHumanFinish != null && !this.mpEnded && this.raceTime - this.firstHumanFinish > 45) this.endMpRace();
    } else if (this.player) {
      this.net.send({ t: 's', c: this.player.netState() });
    }
  }

  // ------------------------------------------------------------ Simulation
  rubber(c) {
    if (this.mode !== 'solo' || !this.player || this.player.finished) return 1;
    const d = c.raceDist - this.player.raceDist;
    if (d > 50) return 0.93;
    if (d < -50) return 1.05;
    return 1;
  }

  simulate(dt, active) {
    const w = this.world, tr = w.track, cars = this.cars;
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / n;
    const inp = this.player ? this.input.read(dt, this.player) : IDLE;
    if (this.player && active && this.input.consume('reset') && !this.player.finished) this.player.resetToTrack(tr);
    const P = this.player;
    for (let k = 0; k < n; k++) {
      for (const c of cars) {
        if (c.isRemote) continue;
        let control = IDLE;
        if (c === P && !c.finished && this.mode !== 'attract') control = inp;
        else if (c.ai) control = c.ai.update(h, c, cars, tr, { started: active, speedMul: this.rubber(c) * (this.gripSpeed || 1) });
        c.physics(h, control, active);
        const hit = c.collideWalls(tr);
        c.vertical(h, tr);
        if (c === P && hit > 3.2 && this.time - this.lastImpact > 0.22) {
          this.lastImpact = this.time;
          this.audio.impact(hit);
          this.rig.bump(Math.min(0.6, hit * 0.03));
          this.screenfx.hit(hit);
          this.vibrate(Math.min(60, 12 + hit * 3));
        }
      }
      for (let i = 0; i < cars.length; i++) {
        for (let j = i + 1; j < cars.length; j++) {
          const a = cars[i], b = cars[j];
          if (a.isRemote && b.isRemote) continue;
          const imp = collideCars(a, b);
          if (imp > 3 && (a === P || b === P) && this.time - this.lastImpact > 0.25) {
            this.lastImpact = this.time;
            this.audio.impact(imp * 0.8);
            this.screenfx.hit(imp * 0.6);
            this.vibrate(Math.min(45, 10 + imp * 2));
            this.rig.bump(Math.min(0.4, imp * 0.02));
          }
        }
      }
      for (const c of cars) if (!c.isRemote) c.updateProgress(tr, h, this.raceTime, this.laps, this.onCarEvent);
    }
    const rt = performance.now() - 110;
    for (const c of cars) {
      if (!c.isRemote) continue;
      c.interpolate(rt);
      tr.project(c.x, c.z, c.trackIdx, PRJ, c.y);
      c.trackIdx = PRJ.i; c.y = PRJ.y; c.slope = PRJ.slope; c.tx = PRJ.tx; c.tz = PRJ.tz;
      c.surf = tr.surf ? tr.surfAt(c.x, c.z, PRJ.i) : 0;
      c.air = c.alt > tr.rampAt(c.x, c.z) + 0.1;
      c.raceDist = c.lap * tr.length + c.s;
      if (c.netFinished && !c.finished) { c.finished = true; c.finishTime = this.raceTime; }
    }
    for (const c of cars) c.updateVisual(dt, w, true);
    // Ereignisse
    if (P) {
      for (const e of P.events) {
        if (e.type === 'driftBoost') { this.audio.whoosh(); this.ui.flash('DRIFT BOOST!', 'boost', 900); this.vibrate(25); }
        if (e.type === 'pad') { this.audio.whoosh(); this.vibrate(15); }
        if (e.type === 'water') { this.audio.splash(); this.audio.splash(); this.screenfx.splash(Math.round(14 + e.speed * 1.2), 'water'); this.vibrate(35); this.rig.bump(0.15); }
        if (e.type === 'puddle') { this.audio.splash(); this.screenfx.splash(Math.round(10 + e.speed)); this.vibrate(20); }
        if (e.type === 'bump') { this.audio.thump(Math.min(1, e.speed / 20)); this.rig.bump(0.08 + e.speed * 0.006); this.vibrate(18); }
        if (e.type === 'jump') { this.audio.whoosh(); }
        if (e.type === 'land') { this.audio.thump(Math.min(1, e.power / 7)); this.audio.impact(Math.min(5, e.power * 0.6)); this.rig.bump(Math.min(0.5, 0.1 + e.power * 0.04)); this.screenfx.hit(e.power * 0.6); this.vibrate(Math.min(70, 20 + e.power * 5)); if (e.air > 0.45) this.ui.flash('AIRTIME!', 'boost', 700); }
      }
    }
    for (const c of cars) c.events.length = 0;
  }

  // ------------------------------------------------------------ Frame
  tick(dt) {
    this.time += dt;
    this.frame++;
    this.perf(dt);
    if (this.state === 'editor' && this.editor) {
      this.input.read(dt);
      this.input.clearEdges();
      this.audio.update(0, 0, 0, false, false);
      this.audio.weather(0, 0, false);
      this.editor.update(dt);
      if (!this.skipRender) this.editor.render();
      return;
    }
    if (!this.world) return;
    const w = this.world;
    if (this.input.consume('cam') && this.mode !== 'attract') this.cycleCamera();
    if (this.input.consume('mute')) { this.settings.sound = !this.settings.sound; this.saveSettings(); this.audio.setEnabled(this.settings.sound); this.ui.toast(this.settings.sound ? 'Sound on' : 'Sound off'); }
    if (this.input.consume('pause') && (this.state === 'race' || this.state === 'countdown' || this.state === 'post')) this.togglePause();
    let focusCar = this.player;
    if (!this.paused) {
      switch (this.state) {
        case 'attract':
        case 'lobbyIdle':
          this.simulate(dt, true);
          break;
        case 'mpwait':
          this.simulate(dt, false);
          break;
        case 'countdown':
          this.updateCountdown(dt);
          this.simulate(dt, this.state === 'race');
          break;
        case 'race':
        case 'post':
        case 'results':
          this.raceTime += dt;
          this.simulate(dt, true);
          break;
        default: break;
      }
    } else this.input.read(dt);
    this.input.clearEdges();
    // Kamera
    if (this.state === 'attract' || this.state === 'lobbyIdle' || !this.player) {
      this.camSwitch -= dt;
      if (this.camSwitch <= 0 || !this.cars[this.camTarget]) {
        this.camTarget = ((this.camTarget || 0) + 1) % Math.max(1, this.cars.length);
        this.camSwitch = 9;
        this.rig.snap();
      }
      focusCar = this.cars[this.camTarget] || this.cars[0];
      if (focusCar) this.rig.cinematic(dt, focusCar, w);
    } else {
      this.rig.follow(dt, this.player, w);
      const e = this.camera.matrixWorld.elements;
      const fl = Math.hypot(e[8], e[10]) || 1;
      this.input.view.fx = -e[8] / fl; this.input.view.fz = -e[10] / fl;
    }
    if (w.waterCars) w.updateWaterCars(this.cars);
    if (w.updateHQ) w.updateHQ(this.paused ? 0 : dt, this.cars);
    // Schlamm spritzt auf die Kamera
    if (this.player && RACE_STATES.has(this.state) && !this.paused && this.player.surf === 1 && this.player.speed > 11 && Math.random() < dt * 0.9) this.screenfx.splash(1 + Math.floor(Math.random() * 2), 'mud');
    if (focusCar) {
      const f = this.tmpF || (this.tmpF = new THREE.Vector3());
      f.copy(this.rig.focus);
      w.update(this.paused ? 0 : dt, f, focusCar.s, this.camera, this.renderer.getPixelRatio());
      this.handleWeatherEvents(w);
    }
    // HUD + Ton
    if (this.player && RACE_STATES.has(this.state)) {
      this.updateHUD();
      const p = this.player, inp = this.input.state;
      const slip = (Math.abs(p.vR) > 2.4 && p.speed > 5) || p.hand || (p.braking && p.vF > 8) ? Math.min(1, Math.abs(p.vR) / 7 + 0.25) : 0;
      const thr = this.state === 'countdown' || this.state === 'mpwait' ? inp.throttle : (p.finished ? 0.4 : inp.throttle);
      this.audio.update(Math.min(1.25, p.speed / p.stats.maxSpeed), thr, this.paused ? 0 : slip, p.boost > 0, !this.paused);
      this.screenfx.update(this.paused ? 0 : dt, Math.min(1.2, p.speed / 22), p.boost > 0, !this.paused && this.state !== 'mpwait');
    } else this.audio.update(0, 0, 0, false, false);
    const fxw = w.fx;
    this.audio.weather(w.rain ? (w.storm ? 1.6 : 1) : 0, (w.blizzard || w.storm) && fxw ? 0.45 + fxw.gust * 0.55 : (w.snow ? 0.25 : 0), RACE_STATES.has(this.state) && !this.paused);
    this.netTick(dt);
    if (!this.skipRender) this.render();
  }

  handleWeatherEvents(w) {
    const fx = w.fx;
    if (!fx) return;
    const inRace = RACE_STATES.has(this.state);
    if (inRace) this.screenfx.flash(fx.flash || 0);
    for (const e of fx.events) {
      if (e.type === 'lightning') {
        const p = e.power;
        setTimeout(() => { if (this.world === w) { this.audio.thunder(p); if (inRace) this.vibrate(Math.round(30 * p)); } }, e.delay * 1000);
      } else if (e.type === 'gust') {
        this.audio.gust();
        if (inRace) this.rig.bump(0.12);
      }
    }
    fx.events.length = 0;
  }

  updateHUD() {
    const p = this.player;
    const rank = this.ranking();
    const pos = rank.indexOf(p) + 1;
    this.ui.hud({
      pos, of: rank.length,
      lap: clamp(p.lap + 1, 1, this.laps), laps: this.laps,
      time: p.finished ? p.finishTime : this.raceTime,
      best: p.bestLap, speed: p.speed * CONFIG.SPEED_KMH,
      drift: p.boost > 0 ? 1 : p.driftCharge / 2.6, boost: p.boost > 0,
    });
    if (this.frame % 12 === 0) this.ui.standings(rank.map((c) => ({ id: c.id, name: c.name, color: c.color })), this.myId);
    if (this.frame % 2 === 0) this.ui.drawMinimap(this.cars, this.myId);
    if (this.state === 'race' && p.wrongWayT > 1.2 && !p.finished && this.frame % 30 === 0) this.ui.flash('WRONG WAY!', 'warn', 700);
  }

  render() {
    if (this.state === 'editor' && this.editor) { this.editor.update(0); this.editor.render(); return; }
    if (!this.world) return;
    if (this.usePost && this.post.setFocus) {
      // Schärfeebene dort, wo das eigene Auto (oder die Kamera-Mitte) ist
      const f = this.tmpFocusV || (this.tmpFocusV = new THREE.Vector3());
      const c = this.player || null;
      if (c) f.set(c.x, c.y + 0.5, c.z); else f.copy(this.rig.focus);
      f.project(this.camera);
      const y = clamp((f.y + 1) / 2, 0.25, 0.75);
      this.focusY = this.focusY == null ? y : this.focusY + (y - this.focusY) * 0.15;
      this.post.setFocus(this.focusY);
      this.post.setTilt(this.settings.screenfx !== false);
    }
    if (this.usePost) {
      if (this.post.setTime) this.post.setTime(this.world.time || 0);
      this.post.render();
    } else this.renderer.render(this.world.scene, this.camera);
    // Spiegelung für das nächste Bild (nutzt die schon berechneten Schatten)
    if (this.world.mirror) this.world.mirror.render(this.renderer, this.world.scene, this.camera);
  }
}

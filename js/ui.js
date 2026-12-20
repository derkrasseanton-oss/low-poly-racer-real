import { BIOMES, TIMES, WEATHERS, CAR_TYPES, CAR_COLORS, QUALITY, CONFIG } from './config.js';
import { fmtTime, escapeHTML } from './util.js';
import { generateLayout, drawLayoutPreview, sanitizeLayout } from './track.js';
import { loadSavedTracks, dataToLayout } from './editor.js';
import { MAPS, mapById, mapLayout } from './maps.js';
import { CAM_MODES } from './camera.js';
import { renderCarThumb, KENNEY, cleanLivery, PATTERNS, FINISHES, DEFAULT_LIVERY } from './kenney.js';

const $ = (id) => document.getElementById(id);

function seg(el, options, value, onChange, disabled = false) {
  el.innerHTML = options.map((o) => `<button type="button" class="seg-b${String(o.v) === String(value) ? ' on' : ''}" data-v="${escapeHTML(o.v)}"${disabled ? ' disabled' : ''}>${escapeHTML(o.label)}</button>`).join('');
  el.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b || disabled) return;
    el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    onChange(b.dataset.v);
  };
}

function stepper(el, value, min, max, onChange, disabled = false) {
  el.innerHTML = `<button type="button" data-d="-1"${disabled ? ' disabled' : ''} aria-label="weniger">−</button><span>${value}</span><button type="button" data-d="1"${disabled ? ' disabled' : ''} aria-label="mehr">+</button>`;
  let v = value;
  el.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b || disabled) return;
    v = Math.max(min, Math.min(max, v + Number(b.dataset.d)));
    el.querySelector('span').textContent = v;
    onChange(v);
  };
}

export class UI {
  constructor(game) {
    this.game = game;
    this.els = {};
    this.flashT = null;
    this.msgQueue = [];
    this.lastHud = {};
    this.bindMenu();
    this.bindOverlays();
    this.mini = $('minimap');
    this.miniCtx = this.mini.getContext('2d');
    this.miniBg = null;
  }

  // ------------------------------------------------------------ Bildschirme
  showLoading(text) {
    $('loading').classList.add('show');
    this.setLoading(0, text);
  }
  setLoading(p, text) {
    $('load-bar').style.width = `${Math.round(p * 100)}%`;
    if (text) $('load-text').textContent = text;
  }
  hideLoading() { $('loading').classList.remove('show'); }

  showMenu(panel = 'p-main') {
    $('menu').classList.add('show');
    document.body.classList.remove('racing');
    this.go(panel);
    this.showHUD(false);
    this.showTouch(false);
  }
  hideMenu() { $('menu').classList.remove('show'); }

  go(id) {
    document.querySelectorAll('#menu .panel').forEach((p) => p.classList.toggle('show', p.id === id));
    this.panel = id;
    $('menu').dataset.panel = id;
    if (id === 'p-solo') this.renderRaceForm($('solo-form'), this.game.settings.race, (r) => { this.game.settings.race = r; this.game.saveSettings(); }, false);
    if (id === 'p-settings') this.renderSettings();
    if (id === 'p-paint') this.renderPaint();
    if (id === 'p-mp') {
      $('mp-status').textContent = '';
      const code = $('in-code');
      if (!code.value && this.game.pendingRoom) code.value = this.game.pendingRoom;
    }
    const scroller = document.querySelector('#menu .menu-side');
    if (scroller) scroller.scrollTop = 0;
  }

  showHUD(on) { $('hud').classList.toggle('hidden', !on); document.body.classList.toggle('racing', on); }
  showTouch(on) {
    $('touch').classList.toggle('hidden', !on);
    this.game.input.rects = null;
    const hint = $('t-hint');
    if (on) {
      hint.classList.remove('gone');
      clearTimeout(this.hintT);
      this.hintT = setTimeout(() => hint.classList.add('gone'), 5000);
    }
  }

  // ------------------------------------------------------------ Hauptmenü
  bindMenu() {
    const g = this.game;
    document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => { g.audio.unlock(); this.go(b.dataset.go); }));
    const name = $('in-name');
    name.value = g.settings.name;
    name.addEventListener('input', () => {
      g.settings.name = name.value.replace(/[<>]/g, '').slice(0, 14) || 'Spieler';
      g.saveSettings();
      g.onCarChanged();
    });
    this.renderGarage();
    this.placeGarage();
    window.addEventListener('resize', () => this.placeGarage());
    this.startTips();
    $('btn-solo-start').addEventListener('click', () => {
      const r = g.settings.race;
      if (r.track === 'custom' && !(r.custom && r.custom.layout)) { this.toast('Du hast noch keine eigene Strecke. Baue eine im Strecken-Editor oder wähle eine fertige Strecke.', 4000); return; }
      g.audio.unlock(); g.startSolo();
    });
    $('btn-editor').addEventListener('click', () => { g.audio.unlock(); g.openEditor(); });
    $('btn-host').addEventListener('click', () => { g.audio.unlock(); g.hostRoom(); });
    $('btn-join').addEventListener('click', () => { g.audio.unlock(); g.joinRoom($('in-code').value.trim()); });
    $('in-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-join').click(); });
    $('in-code').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
    $('btn-copy').addEventListener('click', () => this.copyInvite());
    $('btn-share').addEventListener('click', () => this.shareInvite());
    if (!navigator.share) $('btn-share').style.display = 'none';
    $('btn-lobby-start').addEventListener('click', () => g.hostStartRace());
    $('btn-leave').addEventListener('click', () => g.leaveRoom());
    const fs = $('btn-fullscreen');
    if (fs) {
      if (!document.fullscreenEnabled) fs.style.display = 'none';
      fs.addEventListener('click', () => g.toggleFullscreen());
    }
  }

  renderGarage() {
    const g = this.game;
    const el = $('car-types');
    el.innerHTML = Object.entries(CAR_TYPES).map(([v, t]) => `<button type="button" class="car-b${v === g.settings.carType ? ' on' : ''}" data-v="${v}" aria-label="${escapeHTML(t.label)}"><span class="thumb"></span><b>${escapeHTML(t.label)}</b></button>`).join('');
    el.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      g.settings.carType = b.dataset.v; g.saveSettings(); g.onCarChanged();
      this.renderCarInfo();
      this.renderThumbs(true);
    };
    const sw = $('car-colors');
    sw.innerHTML = CAR_COLORS.map((c) => `<button type="button" class="sw${c === g.settings.carColor ? ' on' : ''}" data-c="${c}" style="--c:${c}" aria-label="Farbe ${c}"></button>`).join('');
    sw.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      sw.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      g.settings.carColor = b.dataset.c; g.saveSettings(); g.onCarChanged();
      this.renderThumbs();
    };
    this.renderCarInfo();
    this.renderThumbs();
  }

  /** Lackiererei: Farben, Muster, Lackart, Startnummer */
  renderPaint() {
    const g = this.game, L = g.settings.livery;
    const changed = () => {
      g.settings.livery = cleanLivery(L);
      g.saveSettings(); g.onCarChanged();
      this.paintPreview();
    };
    const swatches = (el, cur, set) => {
      const custom = !CAR_COLORS.includes(cur);
      el.innerHTML = CAR_COLORS.map((c) => `<button type="button" class="sw${c === cur ? ' on' : ''}" data-c="${c}" style="--c:${c}" aria-label="Farbe ${c}"></button>`).join('')
        + `<label class="sw sw-pick${custom ? ' on' : ''}" style="--c:${custom ? cur : '#888'}" title="Eigene Farbe"><input type="color" value="${cur}" aria-label="Eigene Farbe"></label>`;
      el.onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        el.querySelectorAll('.sw').forEach((x) => x.classList.toggle('on', x === b));
        set(b.dataset.c);
      };
      const inp = el.querySelector('input');
      inp.oninput = () => {
        el.querySelectorAll('.sw').forEach((x) => x.classList.remove('on'));
        const pk = el.querySelector('.sw-pick'); pk.classList.add('on'); pk.style.setProperty('--c', inp.value);
        set(inp.value);
      };
    };
    swatches($('pp-c1'), g.settings.carColor, (c) => { g.settings.carColor = c; g.saveSettings(); g.onCarChanged(); this.paintPreview(); this.renderThumbs(); });
    swatches($('pp-c2'), L.color2, (c) => { L.color2 = c; changed(); });
    seg($('pp-pat'), PATTERNS.map((label, v) => ({ v, label })), L.pattern, (v) => { L.pattern = Number(v); changed(); });
    seg($('pp-fin'), FINISHES.map((f, v) => ({ v, label: f.label })), L.finish, (v) => { L.finish = Number(v); changed(); });
    stepper($('pp-num'), L.number, 0, 99, (v) => { L.number = v; changed(); });
    $('pp-rand').onclick = () => {
      const R = (n) => Math.floor(Math.random() * n);
      g.settings.carColor = CAR_COLORS[R(CAR_COLORS.length)];
      Object.assign(L, { color2: CAR_COLORS[R(CAR_COLORS.length)], pattern: 1 + R(PATTERNS.length - 1), finish: R(FINISHES.length), number: 1 + R(99) });
      changed(); this.renderPaint(); this.renderThumbs();
    };
    $('pp-reset').onclick = () => { Object.assign(L, DEFAULT_LIVERY); changed(); this.renderPaint(); };
    this.paintPreview();
  }

  paintPreview() {
    const g = this.game;
    if (!KENNEY.ready) return;
    clearTimeout(this.ppT);
    this.ppT = setTimeout(() => {
      const url = renderCarThumb(g.renderer, g.settings.carType, g.settings.carColor, 340, 190, -0.85, g.settings.livery);
      const img = $('pp-img');
      if (url && img) img.src = url;
      this.renderThumbs(true);
    }, 20);
  }

  /** Garage: Name und Werte-Balken des gewählten Fahrzeugs */
  renderCarInfo() {
    const g = this.game;
    const t = CAR_TYPES[g.settings.carType] || Object.values(CAR_TYPES)[0];
    const nm = $('g-car-name');
    if (nm) nm.textContent = t.label;
    const box = $('g-stats');
    if (!box) return;
    const all = Object.values(CAR_TYPES);
    const norm = (k, v) => {
      const xs = all.map((c) => c[k]);
      const lo = Math.min(...xs), hi = Math.max(...xs);
      return hi > lo ? 0.38 + 0.62 * (v - lo) / (hi - lo) : 0.7;
    };
    const stats = [
      ['Tempo', norm('maxSpeed', t.maxSpeed)],
      ['Beschleunigung', norm('accel', t.accel * t.push) ],
      ['Grip', norm('grip', t.grip)],
      ['Wendigkeit', norm('yaw', t.yaw)],
    ];
    // Beschleunigung: accel*push normieren
    const ap = all.map((c) => c.accel * c.push);
    stats[1][1] = 0.38 + 0.62 * (t.accel * t.push - Math.min(...ap)) / Math.max(0.001, Math.max(...ap) - Math.min(...ap));
    box.innerHTML = stats.map(([k, v]) => `<div class="g-stat"><span>${k}</span><i><b style="width:${Math.round(v * 100)}%"></b></i></div>`).join('');
  }

  /** Fahrzeug-Karten auf großen Bildschirmen rechts, sonst unter dem Menü */
  placeGarage() {
    const gar = $('garage');
    if (!gar) return;
    const wide = window.innerWidth >= 980 && window.innerHeight >= 580;
    const main = $('p-main');
    if (wide && gar.parentElement !== $('menu')) $('menu').insertBefore(gar, $('menu-tip'));
    else if (!wide && gar.parentElement !== main) main.insertBefore(gar, main.querySelector('.credits'));
    $('menu').classList.toggle('wide', wide);
  }

  startTips() {
    const tips = [
      'Lange Drifts laden die Leiste auf. Lässt du los, gibt es einen Boost.',
      'Orange Pfeilfelder geben Boost, Bodenwellen bremsen dich.',
      'Schlamm und Sand haben weniger Grip: früher bremsen!',
      'Wasserdurchfahrten bremsen stark, waschen das Auto aber wieder sauber.',
      'Mit C wechselst du die Kamera, mit R kommst du zurück auf die Strecke.',
      'Im Strecken-Editor baust du eigene Kurse und testest sie sofort.',
      'Auf Grafik „Hoch“ spiegeln sich Pfützen und das Laub wirbelt auf.',
      'Multiplayer: Raum erstellen und den Code an Freunde schicken.',
    ];
    const el = $('menu-tip-text');
    if (!el) return;
    let i = Math.floor(Math.random() * tips.length);
    const show = () => {
      el.classList.remove('in');
      void el.offsetWidth;
      el.textContent = tips[i % tips.length];
      el.classList.add('in');
      i++;
    };
    show();
    clearInterval(this.tipT);
    this.tipT = setInterval(() => { if ($('menu').classList.contains('show')) show(); }, 7000);
  }

  /** Vorschaubilder der Kenney-Fahrzeuge in der gewählten Farbe */
  renderThumbs(bigOnly = false) {
    if (!KENNEY.ready) return;
    const g = this.game;
    clearTimeout(this.thumbT);
    this.thumbT = setTimeout(() => {
      if (!bigOnly) {
        document.querySelectorAll('#car-types .car-b').forEach((b) => {
          const url = renderCarThumb(g.renderer, b.dataset.v, g.settings.carColor);
          if (url) b.querySelector('.thumb').style.backgroundImage = `url(${url})`;
        });
      }
      const img = $('g-car-img');
      if (img) {
        const url = renderCarThumb(g.renderer, g.settings.carType, g.settings.carColor, 300, 168, -0.5, g.settings.livery);
        if (url) { img.src = url; img.classList.remove('pop'); void img.offsetWidth; img.classList.add('pop'); }
      }
    }, 30);
  }

  renderRaceForm(el, race, onChange, readOnly) {
    const r = { ...race };
    if (!r.track) r.track = r.custom ? 'custom' : 'seed';
    if (r.track === 'map' && !mapById(r.map)) r.map = MAPS[0].id;
    const dis = readOnly ? 'disabled' : '';
    const inMp = !!(this.game.net && this.game.net.active);
    el.innerHTML = `
      <div class="field"><label>Strecke</label>
        <div class="seg" data-k="tmode"></div>
        <div class="trk-pane" data-pane="map"><div class="map-grid"></div></div>
        <div class="trk-pane" data-pane="seed"><div class="seed"><input type="number" inputmode="numeric" min="0" max="99999" data-k="seed" ${dis} aria-label="Strecken-Nummer">
          <button type="button" class="btn small" data-act="dice" ${dis}>Neu würfeln</button>
          <button type="button" class="btn small" data-act="orig" ${dis} title="Original-Kurs aus Kenneys Starter Kit">Original</button>
          <canvas class="preview" width="216" height="144"></canvas></div></div>
        <div class="trk-pane" data-pane="custom"><div class="trk-row"><select class="trk-sel" data-k="track" ${dis} aria-label="Eigene Strecke wählen"></select>
          <button type="button" class="btn small" data-act="edit" ${dis}>Bearbeiten</button></div>
          <div class="seed"><canvas class="preview" width="216" height="144"></canvas></div></div>
        <p class="hint small" data-k="tname"></p>
      </div>
      <div class="field"><label>Welt</label><div class="seg wrap" data-k="biome"></div></div>
      <div class="field"><label>Tageszeit</label><div class="seg" data-k="time"></div></div>
      <div class="field"><label>Wetter</label><div class="seg wrap" data-k="weather"></div></div>
      <div class="field"><label>Schaden</label><div class="seg wrap" data-k="damage"></div></div>
      <div class="field two">
        <div><label>Runden</label><div class="stepper" data-k="laps"></div></div>
        <div><label>KI-Gegner</label><div class="stepper" data-k="bots"></div></div>
      </div>`;
    const fire = () => onChange({ ...r });
    const rerender = () => this.renderRaceForm(el, r, onChange, readOnly);
    const q = (k) => el.querySelector(`[data-k="${k}"]`);
    seg(q('biome'), Object.entries(BIOMES).map(([v, b]) => ({ v, label: b.label })), r.biome, (v) => {
      r.biome = v;
      if (v === 'winter' && r.weather === 'rain') r.weather = 'snow';
      if (v === 'winter' && r.weather === 'storm') r.weather = 'blizzard';
      fire();
      rerender();
    }, readOnly);
    seg(q('time'), Object.entries(TIMES).map(([v, t]) => ({ v, label: t.label })), r.time, (v) => { r.time = v; fire(); }, readOnly);
    seg(q('weather'), Object.entries(WEATHERS).map(([v, t]) => ({ v, label: t.label })), r.weather, (v) => { r.weather = v; fire(); }, readOnly);
    seg(q('damage'), [{ v: 0, label: 'Aus' }, { v: 1, label: 'Sichtbar' }, { v: 2, label: 'Sichtbar + langsamer' }], r.damage ?? 1, (v) => { r.damage = Number(v); fire(); }, readOnly);
    stepper(q('laps'), r.laps, 1, 20, (v) => { r.laps = v; fire(); }, readOnly);
    stepper(q('bots'), r.bots, 0, 7, (v) => { r.bots = v; fire(); }, readOnly);
    const tname = q('tname');
    const facts = (info) => (info ? `${info.tiles} Kacheln · ${info.corners} Kurven · ${Math.round(info.length * CONFIG.SPEED_KMH / 3.6)} m` : '');
    const saved = readOnly ? [] : loadSavedTracks();
    const firstSaved = () => {
      for (const t of saved) { const res = dataToLayout(t.data); if (res.layout) return { t, layout: res.layout }; }
      return null;
    };
    const applyWorld = (w) => { if (w && BIOMES[w.biome]) { r.biome = w.biome; r.time = TIMES[w.time] ? w.time : r.time; r.weather = WEATHERS[w.weather] ? w.weather : r.weather; } };
    // Art der Strecke
    seg(q('tmode'), [{ v: 'map', label: 'Fertige Strecken' }, { v: 'seed', label: 'Zufall' }, { v: 'custom', label: 'Eigene' }], r.track, (v) => {
      r.track = v;
      if (v === 'map') { if (!mapById(r.map)) r.map = MAPS[0].id; applyWorld(mapById(r.map).world); }
      if (v === 'custom' && !r.custom) {
        const f = firstSaved();
        if (f) { r.custom = { id: f.t.id, name: f.t.name, layout: f.layout }; applyWorld(f.t.data.world); }
      }
      fire();
      rerender();
    }, readOnly);
    el.querySelectorAll('.trk-pane').forEach((p) => { p.style.display = p.dataset.pane === r.track ? '' : 'none'; });

    if (r.track === 'map') {
      const grid = el.querySelector('.map-grid');
      grid.innerHTML = MAPS.map((m) => `<button type="button" class="map-b${m.id === r.map ? ' on' : ''}" data-map="${m.id}" ${dis}>
        <canvas width="192" height="120"></canvas><b>${escapeHTML(m.name)}</b><small>${escapeHTML(BIOMES[m.world.biome].label)} · ${escapeHTML(WEATHERS[m.world.weather].label)}${m.world.time === 'night' ? ' · Nacht' : m.world.time === 'sunset' ? ' · Abend' : ''}</small></button>`).join('');
      grid.querySelectorAll('.map-b').forEach((b) => {
        const L = mapLayout(b.dataset.map);
        if (L) { try { drawLayoutPreview(b.querySelector('canvas').getContext('2d'), L, 192, 120); } catch { /* egal */ } }
        b.addEventListener('click', () => {
          if (readOnly) return;
          r.track = 'map'; r.map = b.dataset.map;
          applyWorld(mapById(r.map).world);
          fire();
          rerender();
        });
      });
      const M = mapById(r.map), L = mapLayout(r.map);
      const info = L ? this.layoutInfo(L) : null;
      tname.textContent = `${M.desc} · ${facts(info)}`;
    } else if (r.track === 'seed') {
      const seedIn = q('seed');
      seedIn.value = r.seed;
      const cv = el.querySelector('[data-pane="seed"] canvas.preview');
      const drawPrev = () => {
        const info = this.drawPreview(cv, r.seed);
        tname.textContent = r.seed === 0 ? 'Original-Kurs aus Kenneys Starter Kit' : `Zufallsstrecke Nr. ${r.seed} · ${facts(info)}`;
      };
      seedIn.addEventListener('change', () => {
        r.seed = Math.max(0, Math.min(99999, Math.floor(Number(seedIn.value) || 0)));
        seedIn.value = r.seed;
        fire(); drawPrev();
      });
      el.querySelector('[data-act="dice"]').addEventListener('click', () => {
        r.seed = 1 + Math.floor(Math.random() * 99998);
        seedIn.value = r.seed;
        fire(); drawPrev();
      });
      el.querySelector('[data-act="orig"]').addEventListener('click', () => {
        r.seed = 0;
        seedIn.value = r.seed;
        fire(); drawPrev();
      });
      drawPrev();
    } else {
      // eigene Strecken aus dem Editor
      if (!readOnly && r.custom && r.custom.id) {
        const t = saved.find((x) => x.id === r.custom.id);
        const res = t && dataToLayout(t.data);
        if (res && res.layout && JSON.stringify(res.layout) !== JSON.stringify(r.custom.layout)) { r.custom = { id: t.id, name: t.name, layout: res.layout }; fire(); }
      }
      const sel = q('track');
      const opts = saved.map((t) => ({ v: t.id, label: `★ ${t.name}` }));
      if (r.custom && !opts.some((o) => o.v === r.custom.id)) opts.unshift({ v: r.custom.id || 'x', label: `★ ${r.custom.name}` });
      if (!opts.length) opts.push({ v: '', label: 'Noch keine eigenen Strecken' });
      sel.innerHTML = opts.map((o) => `<option value="${escapeHTML(o.v)}">${escapeHTML(o.label)}</option>`).join('');
      sel.value = r.custom ? (r.custom.id || 'x') : '';
      const editB = el.querySelector('[data-act="edit"]');
      editB.textContent = r.custom ? 'Bearbeiten' : 'Editor öffnen';
      if (inMp) editB.style.display = 'none';
      const cv = el.querySelector('[data-pane="custom"] canvas.preview');
      const cl = r.custom ? sanitizeLayout(r.custom.layout) : null;
      const info = cl ? this.drawPreview(cv, cl) : null;
      cv.style.display = cl ? '' : 'none';
      tname.textContent = cl ? `„${r.custom.name}“ · ${facts(info)}` : 'Baue im Strecken-Editor eine Strecke und speichere sie, dann kannst du sie hier wählen.';
      sel.addEventListener('change', () => {
        if (!sel.value) return;
        const t = loadSavedTracks().find((x) => x.id === sel.value);
        const res = t && dataToLayout(t.data);
        if (!res || !res.layout) { this.toast(res && res.error ? res.error : 'Diese Strecke ist nicht fertig.', 3500); sel.value = r.custom ? r.custom.id : ''; return; }
        r.custom = { id: t.id, name: t.name, layout: res.layout };
        applyWorld(t.data.world);
        fire();
        rerender();
      });
      editB.addEventListener('click', () => {
        const t = r.custom && loadSavedTracks().find((x) => x.id === r.custom.id);
        this.game.openEditor(t || null);
      });
    }
  }

  layoutInfo(lay) {
    const corners = lay.cells.filter((c, k, a) => {
      const p = a[(k - 1 + a.length) % a.length], n = a[(k + 1) % a.length];
      return p[0] !== n[0] && p[1] !== n[1];
    }).length;
    return { tiles: lay.cells.length, corners, length: lay.cells.length * CONFIG.TILE * 0.93 };
  }

  drawPreview(cv, seed) {
    const ctx = cv.getContext('2d');
    const w = cv.width, h = cv.height;
    ctx.clearRect(0, 0, w, h);
    try {
      const lay = typeof seed === 'object' && seed ? seed : generateLayout(seed);
      const S = drawLayoutPreview(ctx, lay, w, h);
      const corners = lay.cells.filter((c, k, a) => {
        const p = a[(k - 1 + a.length) % a.length], n = a[(k + 1) % a.length];
        return p[0] !== n[0] && p[1] !== n[1];
      }).length;
      return { tiles: lay.cells.length, corners, length: S ? S.length : lay.cells.length * CONFIG.TILE };
    } catch (e) { console.warn(e); return null; }
  }

  renderSettings() {
    const g = this.game, s = g.settings;
    seg($('set-quality'), [{ v: 'auto', label: 'Auto' }, ...Object.entries(QUALITY).map(([v, q]) => ({ v, label: q.label }))], s.quality, (v) => { s.quality = v; g.saveSettings(); g.applyQuality(); });
    seg($('set-camera'), CAM_MODES.map((m, i) => ({ v: i, label: m.name })), s.cam, (v) => { s.cam = Number(v); g.saveSettings(); g.rig.mode = s.cam; });
    seg($('set-sound'), [{ v: 'on', label: 'An' }, { v: 'off', label: 'Aus' }], s.sound ? 'on' : 'off', (v) => { s.sound = v === 'on'; g.saveSettings(); g.audio.setEnabled(s.sound); });
    const vol = $('set-volume');
    vol.value = Math.round(s.volume * 100);
    vol.oninput = () => { s.volume = vol.value / 100; g.saveSettings(); g.audio.setVolume(s.volume); };
    seg($('set-layout'), [{ v: 'stick', label: 'Joystick' }, { v: 'buttons', label: 'Pfeiltasten' }, { v: 'slider', label: 'Schieberegler' }], s.touchLayout || 'stick', (v) => { s.touchLayout = v; g.saveSettings(); g.applyControlSettings(); });
    seg($('set-autogas'), [{ v: 'on', label: 'An' }, { v: 'off', label: 'Aus' }], s.autoGas !== false ? 'on' : 'off', (v) => { s.autoGas = v === 'on'; g.saveSettings(); g.applyControlSettings(); });
    const assistOn = s.assist == null ? g.touch : !!s.assist;
    seg($('set-assist'), [{ v: 'on', label: 'An' }, { v: 'off', label: 'Aus' }], assistOn ? 'on' : 'off', (v) => { s.assist = v === 'on'; g.saveSettings(); g.applyControlSettings(); });
    seg($('set-vibrate'), [{ v: 'on', label: 'An' }, { v: 'off', label: 'Aus' }], s.vibrate !== false ? 'on' : 'off', (v) => { s.vibrate = v === 'on'; g.saveSettings(); if (s.vibrate) g.vibrate(30); });
    seg($('set-screenfx'), [{ v: 'on', label: 'An' }, { v: 'off', label: 'Aus' }], s.screenfx !== false ? 'on' : 'off', (v) => { s.screenfx = v === 'on'; g.saveSettings(); g.screenfx.setEnabled(s.screenfx); });
    seg($('set-labels'), [{ v: 'on', label: 'An' }, { v: 'off', label: 'Aus' }], s.labels ? 'on' : 'off', (v) => { s.labels = v === 'on'; g.saveSettings(); g.applyLabels(); });
  }

  // ------------------------------------------------------------ Lobby
  showLobby() {
    this.showMenu('p-lobby');
    this.renderLobby();
  }

  renderLobby() {
    const g = this.game, L = g.lobby;
    if (!L) return;
    $('lobby-code').textContent = g.net.code || '-----';
    const me = g.myId;
    $('lobby-players').innerHTML = L.players.map((p) => `
      <li><i style="background:${escapeHTML(p.color)}"></i><span>${escapeHTML(p.name)}</span>
      <em>${p.id === 0 ? 'Host' : ''}${p.id === me ? (p.id === 0 ? ' · Du' : 'Du') : ''}</em><small>${escapeHTML((CAR_TYPES[p.type] || CAR_TYPES.pickup).label)}</small></li>`).join('');
    const host = g.net.isHost;
    this.renderRaceForm($('lobby-form'), L.settings, (r) => g.hostSetSettings(r), !host);
    $('btn-lobby-start').style.display = host ? '' : 'none';
    $('lobby-status').textContent = host
      ? `${L.players.length} Spieler im Raum. Teile den Code oder Link mit deinen Freunden.`
      : (L.state === 'racing' ? 'Rennen läuft gerade – du bist beim nächsten Rennen dabei.' : 'Warte auf den Host …');
  }

  inviteLink() {
    const u = new URL(location.href);
    u.search = '';
    u.hash = '';
    u.searchParams.set('room', this.game.net.code || '');
    return u.toString();
  }

  copyInvite() {
    const link = this.inviteLink();
    const done = () => this.toast('Link kopiert!');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, () => this.toast(link, 6000));
    else this.toast(link, 6000);
  }

  shareInvite() {
    const link = this.inviteLink();
    navigator.share({ title: 'Low Poly Racer', text: `Fahr mit mir! Raum-Code: ${this.game.net.code}`, url: link }).catch(() => {});
  }

  // ------------------------------------------------------------ Overlays
  bindOverlays() {
    const g = this.game;
    $('btn-pause').addEventListener('click', () => g.togglePause());
    $('btn-resume').addEventListener('click', () => g.togglePause(false));
    $('btn-restart').addEventListener('click', () => { this.hidePause(); g.restartSolo(); });
    $('btn-cam').addEventListener('click', () => g.cycleCamera());
    $('btn-sound-toggle').addEventListener('click', () => { g.settings.sound = !g.settings.sound; g.saveSettings(); g.audio.setEnabled(g.settings.sound); this.updatePauseButtons(); });
    $('btn-quit').addEventListener('click', () => { this.hidePause(); g.quitToMenu(); });
    $('btn-autogas').addEventListener('click', () => { g.settings.autoGas = g.settings.autoGas === false; g.saveSettings(); g.applyControlSettings(); this.updatePauseButtons(); });
    $('btn-assist').addEventListener('click', () => { const cur = g.input.assist; g.settings.assist = !cur; g.saveSettings(); g.applyControlSettings(); this.updatePauseButtons(); });
    $('btn-layout').addEventListener('click', () => {
      const order = ['stick', 'buttons', 'slider'];
      g.settings.touchLayout = order[(order.indexOf(g.settings.touchLayout || 'stick') + 1) % order.length];
      g.saveSettings(); g.applyControlSettings(); this.updatePauseButtons();
    });
    $('btn-again').addEventListener('click', () => g.resultsAgain());
    $('btn-res-menu').addEventListener('click', () => g.quitToMenu());
    $('btn-pause-editor').addEventListener('click', () => { this.hidePause(); g.backToEditor(); });
    $('btn-res-editor').addEventListener('click', () => { this.hideResults(); g.backToEditor(); });
  }

  showPause(mp, editor = false) {
    $('pause').classList.add('show');
    $('btn-pause-editor').style.display = editor ? '' : 'none';
    $('btn-restart').style.display = mp ? 'none' : '';
    $('pause-note').textContent = mp ? 'Im Multiplayer läuft das Rennen weiter.' : '';
    this.updatePauseButtons();
  }
  hidePause() { $('pause').classList.remove('show'); }
  updatePauseButtons() {
    $('btn-sound-toggle').textContent = this.game.settings.sound ? 'Sound aus' : 'Sound an';
    $('btn-cam').textContent = `Kamera: ${CAM_MODES[this.game.rig.mode].name}`;
    const g = this.game;
    $('btn-autogas').textContent = `Auto-Gas: ${g.settings.autoGas !== false ? 'an' : 'aus'}`;
    $('btn-assist').textContent = `Lenkhilfe: ${g.input.assist ? 'an' : 'aus'}`;
    $('btn-layout').textContent = `Steuerung: ${{ slider: 'Schieberegler', buttons: 'Pfeiltasten' }[g.settings.touchLayout] || 'Joystick'}`;
  }

  showResults(rows, { title, status, again, mpClient, editor }) {
    $('btn-res-editor').style.display = editor ? '' : 'none';
    $('res-title').textContent = title || 'Ergebnis';
    const me = this.game.myId;
    $('res-body').innerHTML = rows.map((r, i) => `
      <tr class="${r.id === me ? 'me' : ''}"><td>${i + 1}</td>
      <td><i style="background:${escapeHTML(r.color || '#888')}"></i>${escapeHTML(r.name)}</td>
      <td>${r.time != null ? fmtTime(r.time) : (r.est != null ? `~${fmtTime(r.est)}` : '–')}</td>
      <td>${r.best != null && isFinite(r.best) ? fmtTime(r.best) : '–'}</td></tr>`).join('');
    $('res-status').textContent = status || '';
    $('btn-again').textContent = again || 'Nochmal';
    $('btn-again').style.display = mpClient ? 'none' : '';
    $('results').classList.add('show');
  }
  hideResults() { $('results').classList.remove('show'); }

  // ------------------------------------------------------------ HUD
  hud(d) {
    const L = this.lastHud;
    const set = (id, v) => { if (L[id] !== v) { L[id] = v; $(id).textContent = v; } };
    set('h-pos', String(d.pos));
    set('h-of', `/${d.of}`);
    set('h-lap', `${d.lap}/${d.laps}`);
    set('h-time', fmtTime(d.time));
    set('h-best', d.best != null && isFinite(d.best) ? `Beste ${fmtTime(d.best)}` : '');
    set('h-speed', String(Math.round(d.speed)));
    const dw = `${Math.round(Math.min(1, d.drift) * 100)}%`;
    if (L.drift !== dw) { L.drift = dw; $('h-drift').style.width = dw; }
    const boost = d.boost ? 'boost' : '';
    if (L.boost !== boost) { L.boost = boost; $('h-drift').parentElement.classList.toggle('boost', !!d.boost); }
  }

  standings(list, me) {
    const html = list.slice(0, 8).map((c, i) => `<li class="${c.id === me ? 'me' : ''}"><b>${i + 1}</b><i style="background:${escapeHTML(c.color)}"></i>${escapeHTML(c.name)}</li>`).join('');
    if (html !== this.lastStand) { this.lastStand = html; $('h-standings').innerHTML = html; }
  }

  countdown(text, go = false) {
    const el = $('countdown');
    if (!text) { el.textContent = ''; el.className = ''; return; }
    el.textContent = text;
    el.className = '';
    void el.offsetWidth;
    el.className = go ? 'pop go' : 'pop';
  }

  flash(text, cls = '', ms = 1600) {
    const el = $('h-msg');
    el.textContent = text;
    el.className = `msg show ${cls}`;
    clearTimeout(this.flashT);
    this.flashT = setTimeout(() => { el.className = 'msg'; }, ms);
  }

  toast(text, ms = 2600) {
    const el = $('toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this.toastT);
    this.toastT = setTimeout(() => el.classList.remove('show'), ms);
  }

  // ------------------------------------------------------------ Minimap
  setMinimapTrack(track) {
    const cv = this.mini;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = cv.clientWidth || 170;
    cv.width = size * dpr; cv.height = size * dpr;
    const w = cv.width, h = cv.height;
    const b = track.bounds;
    const sc = Math.min((w - 20 * dpr) / (b.maxX - b.minX), (h - 20 * dpr) / (b.maxZ - b.minZ));
    const ox = (w - (b.maxX - b.minX) * sc) / 2 - b.minX * sc, oz = (h - (b.maxZ - b.minZ) * sc) / 2 - b.minZ * sc;
    this.miniT = { sc, ox, oz, dpr };
    const off = document.createElement('canvas');
    off.width = w; off.height = h;
    const c = off.getContext('2d');
    const path = () => {
      c.beginPath();
      for (let i = 0; i < track.n; i += 3) {
        const x = ox + track.px[i] * sc, y = oz + track.pz[i] * sc;
        if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.closePath();
    };
    c.lineJoin = 'round';
    path(); c.lineWidth = 8 * dpr; c.strokeStyle = 'rgba(0,0,0,0.55)'; c.stroke();
    path(); c.lineWidth = 4.5 * dpr; c.strokeStyle = 'rgba(235,238,242,0.95)'; c.stroke();
    const p0x = ox + track.px[0] * sc, p0y = oz + track.pz[0] * sc;
    c.fillStyle = '#e8322e';
    c.fillRect(p0x - 3 * dpr, p0y - 3 * dpr, 6 * dpr, 6 * dpr);
    this.miniBg = off;
  }

  drawMinimap(cars, me) {
    if (!this.miniBg) return;
    const c = this.miniCtx, T = this.miniT;
    c.clearRect(0, 0, this.mini.width, this.mini.height);
    c.drawImage(this.miniBg, 0, 0);
    let mine = null;
    for (const car of cars) {
      if (car.id === me) { mine = car; continue; }
      c.fillStyle = car.color;
      c.beginPath(); c.arc(T.ox + car.x * T.sc, T.oz + car.z * T.sc, 3.6 * T.dpr, 0, Math.PI * 2); c.fill();
    }
    if (mine) {
      const x = T.ox + mine.x * T.sc, y = T.oz + mine.z * T.sc;
      c.lineWidth = 2.5 * T.dpr; c.strokeStyle = '#fff'; c.fillStyle = mine.color;
      c.beginPath(); c.arc(x, y, 5.5 * T.dpr, 0, Math.PI * 2); c.fill(); c.stroke();
    }
  }

  error(text) {
    const el = $('err');
    el.textContent = text;
    el.classList.remove('hidden');
  }
}

export { CONFIG };

import { IS_POKI } from './platform.js';

// Thin, safe wrapper around the Poki HTML5 SDK (https://sdk.poki.com/html5).
// Outside the Poki build, or when an ad blocker stops the SDK, every call is a harmless
// no-op so the game always keeps running.

const AD_GUARD_MS = 90000;   // never wait longer than this for an ad promise

let sdk = null;
let loadingDone = false;
let playing = false;
let wantPlay = false;        // gameplayStart() asked for while an ad was running
let adBusy = false;
let adWaiters = [];
let muteHook = null;

function guard(promise, fallback, ms = AD_GUARD_MS) {
  return new Promise((resolve) => {
    let done = false;
    const end = (v) => { if (!done) { done = true; clearTimeout(t); resolve(v); } };
    const t = setTimeout(() => end(fallback), ms);
    Promise.resolve(promise).then(end, () => end(fallback));
  });
}

function setAd(on) {
  adBusy = on;
  if (muteHook) { try { muteHook(on); } catch { /* egal */ } }
  if (!on) {
    const w = adWaiters; adWaiters = []; w.forEach((f) => f());
    if (wantPlay) Poki.gameplayStart();
  }
}

export const Poki = {
  get enabled() { return IS_POKI; },
  get active() { return !!sdk; },
  get adBusy() { return adBusy; },
  get playing() { return playing; },

  /** called with true when an ad starts and false when it ends (mute audio, block input) */
  onAd(fn) { muteHook = fn; },

  async init() {
    if (!IS_POKI) return false;
    const P = window.PokiSDK;
    if (!P || typeof P.init !== 'function') return false;
    try {
      await guard(P.init(), null, 6000);
    } catch { /* an ad blocker makes init fail – the game still loads */ }
    sdk = P;
    try { if (/[?&]pokiDebug=1/.test(location.search) && P.setDebug) P.setDebug(true); } catch { /* egal */ }
    return true;
  },

  loadingFinished() {
    if (loadingDone) return;
    loadingDone = true;
    if (sdk) { try { sdk.gameLoadingFinished(); } catch { /* egal */ } }
  },

  gameplayStart() {
    wantPlay = true;
    if (playing || adBusy) return;
    playing = true;
    if (sdk) { try { sdk.gameplayStart(); } catch { /* egal */ } }
  },

  gameplayStop() {
    wantPlay = false;
    if (!playing) return;
    playing = false;
    if (sdk) { try { sdk.gameplayStop(); } catch { /* egal */ } }
  },

  /** Ad at a natural break. Resolves when the game may continue. */
  async commercialBreak() {
    if (!sdk || adBusy) return;
    this.gameplayStop();
    setAd(true);
    try {
      await guard(sdk.commercialBreak(() => { if (muteHook) muteHook(true); }), null);
    } catch { /* egal */ }
    setAd(false);
  },

  /** Opt-in ad for a reward. Resolves true when the reward should be given. */
  async rewardedBreak() {
    if (!IS_POKI) return true;
    if (!sdk || adBusy) return false;
    this.gameplayStop();
    setAd(true);
    let ok = false;
    try {
      ok = !!(await guard(sdk.rewardedBreak({ size: 'medium', onStart: () => { if (muteHook) muteHook(true); } }), false));
    } catch { ok = false; }
    setAd(false);
    return ok;
  },

  /** resolves once no ad is playing */
  adDone() {
    if (!adBusy) return Promise.resolve();
    return new Promise((r) => adWaiters.push(r));
  },

  /** Link that opens the game with these parameters (on Poki: the Poki game page). */
  async shareableURL(params) {
    if (sdk && typeof sdk.shareableURL === 'function') {
      try {
        const u = await guard(sdk.shareableURL(params), null);
        if (u) return String(u);
      } catch { /* egal */ }
    }
    const u = new URL(location.href);
    u.search = ''; u.hash = '';
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    return u.toString();
  },

  /** URL parameter; on Poki this reads the gd-prefixed parameter of the Poki page */
  getURLParam(name) {
    if (sdk && typeof sdk.getURLParam === 'function') {
      try { const v = sdk.getURLParam(name); if (v) return String(v); } catch { /* egal */ }
    }
    try { return new URLSearchParams(location.search).get(name) || ''; } catch { return ''; }
  },
};

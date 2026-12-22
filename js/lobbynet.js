import { CONFIG } from './config.js';
import { NETLIB_GAME_ID } from './platform.js';
import { pieces, assembler } from './net.js';

// Multiplayer for the Poki build: Poki's networking library (Netlib, lib/netlib.min.js).
// Same interface as Net (PeerJS) so the game code does not care which one runs:
// the player who creates a lobby is the host (id 0), everybody else gets 1, 2, 3 …
// On top of that it can list open lobbies, find one (quick play) and publish lobby info.

const READY_MS = 15000;      // wait this long for the lobby server
const HOST_MS = 20000;       // wait this long for the connection to the host
const INFO_DELAY = 400;      // collect lobby info changes for this long

function codeError(code, message) {
  const e = new Error(message || code);
  e.code = code;
  return e;
}

export function lobbyErrorText(err) {
  const c = err && (err.code || err.type);
  switch (c) {
    case 'lobby-not-found': return 'Room not found. Is the code correct?';
    case 'lobby-is-full': return 'That room is full.';
    case 'invalid-password': return 'That room is private.';
    case 'host-gone': return 'The host of that room has left.';
    case 'no-webrtc': return 'This browser does not support WebRTC multiplayer.';
    case 'socket-error': case 'offline': case 'ready-timeout':
      return 'Cannot reach the multiplayer server. Check your internet connection and try again.';
    case 'timeout': return 'Connection timed out. Please try again.';
    default: return (err && err.message) || 'Unknown network error.';
  }
}

export class LobbyNet {
  constructor() {
    this.network = null;
    this.readyP = null;
    this.handlers = {};
    this.resetRoom();
  }

  resetRoom() {
    this.inRoom = false;
    this.isHost = false;
    this.isPublic = true;
    this.code = null;
    this.hostPeer = null;
    this.ids = new Map();        // peer uuid -> number (host side)
    this.peersById = new Map();  // number -> peer uuid
    this.joiners = new Map();    // peer uuid -> assembler
    this.nextId = 1;
    this.info = null;
    this.sentInfo = '';
    clearTimeout(this.infoT);
  }

  static available() {
    return !!(window.netlib && typeof window.netlib.Network === 'function') && typeof window.RTCPeerConnection !== 'undefined';
  }

  get kind() { return 'lobby'; }
  get active() { return this.inRoom; }
  get myPeerId() { return this.network ? this.network.id : ''; }

  on(type, fn) { (this.handlers[type] ||= []).push(fn); }
  emit(type, ...args) { (this.handlers[type] || []).forEach((f) => { try { f(...args); } catch (e) { console.error(e); } }); }

  // ------------------------------------------------------------ connection to the lobby server
  connect() {
    if (this.network && this.ready) return Promise.resolve();
    if (this.readyP) return this.readyP;
    if (!LobbyNet.available()) return Promise.reject(codeError('no-webrtc'));
    this.readyP = new Promise((resolve, reject) => {
      let net;
      try { net = new window.netlib.Network(NETLIB_GAME_ID); } catch (e) { this.readyP = null; reject(e); return; }
      this.network = net;
      this.ready = false;
      let settled = false, errs = 0;
      const fail = (err) => {
        if (settled) return;
        settled = true; clearTimeout(to);
        this.dropNetwork();
        reject(err);
      };
      const to = setTimeout(() => fail(codeError('ready-timeout')), READY_MS);
      net.on('ready', () => {
        if (settled) return;
        settled = true; clearTimeout(to);
        this.ready = true;
        resolve();
      });
      net.on('signalingerror', (e) => {
        if (this.network !== net) return;
        // before the first connection: give Netlib's own reconnect a couple of tries
        if (!settled) { if (++errs >= 3 || (e && e.type === 'server-error')) fail(codeError((e && e.code) || (e && e.type) || 'socket-error', e && e.message)); return; }
        if (e && e.code !== 'missing-recipient' && e.type !== 'socket-error') console.warn('Lobby server:', e.type, e.code || '', e.message);
      });
      net.on('failed', () => { if (this.network === net && !settled) fail(codeError('socket-error')); });
      net.on('close', () => {
        if (this.network !== net) return;
        const wasClient = this.inRoom && !this.isHost;
        this.dropNetwork();
        if (wasClient) this.emit('hostLost');
      });
      net.on('connected', (peer) => this.peerUp(peer));
      net.on('disconnected', (peer) => this.peerDown(peer));
      net.on('message', (peer, channel, data) => this.peerMsg(peer, channel, data));
    });
    return this.readyP;
  }

  dropNetwork() {
    const n = this.network;
    this.network = null; this.ready = false; this.readyP = null; this.upSet = null;
    if (!n) return;
    try {
      if (n.id) n.close('reset');
      else {
        // Netlib's close() does nothing before the first connection: stop its reconnect loop by hand
        n._closing = true;
        if (n.signaling && n.signaling.close) n.signaling.close();
        if (n.unloadListener) window.removeEventListener('unload', n.unloadListener);
      }
    } catch { /* egal */ }
  }

  // ------------------------------------------------------------ peers
  peerUp(peer) {
    const pid = peer && peer.id;
    if (!pid) return;
    (this.upSet ||= new Set()).add(pid);
    if (!this.inRoom) { this.emit('peerUp', pid); return; }
    if (!this.isHost) { if (pid === this.hostPeer) this.emit('hostUp'); return; }
    if (this.ids.has(pid)) return;
    if (this.ids.size >= CONFIG.MAX_PLAYERS - 1) {
      this.sendRaw(pid, { t: 'reject', reason: 'The room is full.' });
      return;
    }
    const id = this.nextId++;
    this.ids.set(pid, id);
    this.peersById.set(id, pid);
    this.emit('join', id);
  }

  peerDown(peer) {
    const pid = peer && peer.id;
    if (!pid) return;
    if (this.upSet) this.upSet.delete(pid);
    this.joiners.delete(pid);
    if (!this.inRoom) return;
    if (!this.isHost) { if (pid === this.hostPeer) this.emit('hostLost'); return; }
    const id = this.ids.get(pid);
    if (id == null) return;
    this.ids.delete(pid);
    this.peersById.delete(id);
    this.emit('leave', id);
  }

  peerMsg(peer, channel, data) {
    if (!this.inRoom || typeof data !== 'string' || data.length > 40000) return;
    const pid = peer && peer.id;
    let from;
    if (this.isHost) { from = this.ids.get(pid); if (from == null) return; } else { if (pid !== this.hostPeer) return; from = 0; }
    let raw;
    try { raw = JSON.parse(data); } catch { return; }
    if (!raw || typeof raw !== 'object') return;
    let join = this.joiners.get(pid);
    if (!join) { join = assembler(); this.joiners.set(pid, join); }
    const msg = join(raw);
    if (msg && typeof msg === 'object') this.emit('message', msg, from);
  }

  // ------------------------------------------------------------ sending
  sendRaw(pid, msg) {
    const n = this.network;
    if (!n || !pid) return;
    const parts = pieces(msg);
    // car positions go over the fast channel; everything else must arrive
    const ch = parts.length === 1 && (msg.t === 's' || msg.t === 'S') ? 'unreliable' : 'reliable';
    for (const m of parts) { try { n.send(ch, pid, JSON.stringify(m)); } catch (e) { console.warn(e); } }
  }

  send(msg) { if (this.inRoom && !this.isHost) this.sendRaw(this.hostPeer, msg); }
  sendTo(id, msg) { if (this.isHost) this.sendRaw(this.peersById.get(id), msg); }
  broadcast(msg, except = -1) {
    if (!this.isHost) return;
    for (const [id, pid] of this.peersById) if (id !== except) this.sendRaw(pid, msg);
  }

  // ------------------------------------------------------------ lobbies
  /** open lobbies of this game version, best first */
  async list() {
    await this.connect();
    let all;
    try { all = await this.network.list({ v: CONFIG.PROTOCOL }); } catch { all = await this.network.list(); }
    const me = this.myPeerId;
    const rooms = (all || []).filter((l) => {
      const d = l && l.customData;
      if (!d || d.v !== CONFIG.PROTOCOL || !l.public || l.hasPassword) return false;
      if (d.host === me) return false;
      if (l.leader && d.host && l.leader !== d.host) return false; // host has left
      return true;
    }).map((l) => ({
      code: l.code,
      players: l.playerCount | 0,
      max: l.maxPlayers || CONFIG.MAX_PLAYERS,
      host: String(l.customData.n || 'Host').slice(0, 14),
      track: String(l.customData.tr || '').slice(0, 28),
      state: l.customData.st === 'racing' ? 'racing' : 'lobby',
      updated: Date.parse(l.updatedAt) || 0,
    }));
    rooms.sort((a, b) => (a.players >= a.max) - (b.players >= b.max) || (a.state === 'racing') - (b.state === 'racing') || b.players - a.players || b.updated - a.updated);
    return rooms;
  }

  async online() {
    await this.connect();
    try { const c = await this.network.getPlayerCounts(); return c && c.online | 0; } catch { return 0; }
  }

  lobbyData(info) {
    return { v: CONFIG.PROTOCOL, host: this.myPeerId, n: '', tr: '', st: 'lobby', ...(info || {}) };
  }

  /** create a lobby; info = { n: host name, tr: track name, st: state } */
  async host(opts = {}) {
    await this.connect();
    if (this.inRoom) this.close();
    const pub = opts.public !== false;
    const data = this.lobbyData(opts.info);
    const code = await this.network.create({ public: pub, maxPlayers: CONFIG.MAX_PLAYERS, codeFormat: 'short', customData: data, canUpdateBy: 'creator' });
    if (!code) throw codeError('socket-error');
    this.resetRoom();
    this.inRoom = true; this.isHost = true; this.isPublic = pub; this.code = String(code);
    this.info = data; this.sentInfo = JSON.stringify(data);
    // peers that connected before create() returned
    if (this.upSet) for (const pid of [...this.upSet]) this.peerUp({ id: pid });
    return this.code;
  }

  /** join by code; resolves once the host is connected */
  async join(code) {
    await this.connect();
    if (this.inRoom) this.close();
    const tryJoin = async (c) => {
      try { return await this.network.join(c); } catch (e) {
        if (e && e.code === 'lobby-not-found' && c !== c.toLowerCase()) return this.network.join(c.toLowerCase());
        throw e;
      }
    };
    const info = await tryJoin(String(code).trim().toUpperCase());
    if (!info) throw codeError('lobby-not-found');
    return this.enterJoined(info);
  }

  enterJoined(info) {
    const d = info.customData || {};
    const host = d.host || info.leader;
    if (!host) { this.network.leave().catch(() => {}); throw codeError('host-gone'); }
    if (d.v != null && d.v !== CONFIG.PROTOCOL) { this.network.leave().catch(() => {}); throw codeError('version', 'That room runs a different game version – please reload the page.'); }
    this.resetRoom();
    this.inRoom = true; this.isHost = false; this.code = String(info.code); this.hostPeer = host;
    this.isPublic = !!info.public;
    if (this.upSet && this.upSet.has(host)) return Promise.resolve(this.code);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { off(); this.close(); reject(codeError(info.leader && info.leader !== host ? 'host-gone' : 'timeout')); }, HOST_MS);
      const up = () => { off(); resolve(this.code); };
      const off = () => { clearTimeout(t); const a = this.handlers.hostUp; if (a) this.handlers.hostUp = a.filter((f) => f !== up); };
      this.on('hostUp', up);
    });
  }

  /** join the best open lobby, or create a public one */
  async quick(info) {
    await this.connect();
    let rooms = [];
    try { rooms = await this.list(); } catch { /* egal */ }
    const open = rooms.filter((r) => r.players < r.max);
    for (const r of open.slice(0, 3)) {
      try { await this.join(r.code); return { created: false, code: this.code }; } catch { /* next one */ }
    }
    // nobody to join: let the server match or create atomically (two quick players end up together)
    try {
      const data = this.lobbyData(info);
      const got = await this.network.joinOrCreate({ maxPlayers: CONFIG.MAX_PLAYERS, codeFormat: 'short', customData: data, canUpdateBy: 'creator', filter: { v: CONFIG.PROTOCOL, st: 'lobby' } });
      if (got) {
        const d = got.customData || {};
        if (d.host === this.myPeerId) {
          this.resetRoom();
          this.inRoom = true; this.isHost = true; this.isPublic = true; this.code = String(got.code);
          this.info = data; this.sentInfo = JSON.stringify(data);
          if (this.upSet) for (const pid of [...this.upSet]) this.peerUp({ id: pid });
          return { created: true, code: this.code };
        }
        await this.enterJoined(got);
        return { created: false, code: this.code };
      }
    } catch (e) { if (this.inRoom) throw e; }
    await this.host({ public: true, info });
    return { created: true, code: this.code };
  }

  /** host: update what the lobby list shows (host name, track, state) */
  setInfo(patch) {
    if (!this.isHost || !this.inRoom) return;
    this.info = { ...this.lobbyData(this.info), ...patch, host: this.myPeerId };
    clearTimeout(this.infoT);
    this.infoT = setTimeout(() => {
      const s = JSON.stringify(this.info);
      if (s === this.sentInfo || !this.network || !this.inRoom) return;
      this.sentInfo = s;
      this.network.setLobbySettings({ customData: this.info }).catch(() => {});
    }, INFO_DELAY);
  }

  /** host: show the lobby in the public list or hide it (code only) */
  async setPublic(on) {
    if (!this.isHost || !this.inRoom || !this.network) return false;
    try { await this.network.setLobbySettings({ public: !!on }); this.isPublic = !!on; return true; } catch { return false; }
  }

  close() {
    const n = this.network;
    const was = this.inRoom;
    this.resetRoom();
    if (n && was) { try { n.leave().catch(() => {}); } catch { /* egal */ } }
  }
}

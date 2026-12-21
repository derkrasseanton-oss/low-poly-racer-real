import { CONFIG } from './config.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// PeerJS verwirft JSON-Nachrichten ab ca. 16 KB ohne Fehlermeldung. Große Nachrichten
// (Strecke beim Rennstart, Lobby mit eigener Strecke) werden deshalb in Stücke geteilt.
const PART = 5000;            // Zeichen pro Stück (höchstens ~15 KB auch mit Umlauten)
const MAX_PARTS = 400;
let partSeq = 1;

function pieces(msg) {
  const s = JSON.stringify(msg);
  if (s.length <= PART) return [msg];
  const id = partSeq++, n = Math.ceil(s.length / PART), out = [];
  for (let i = 0; i < n; i++) out.push({ t: '~p', id, i, n, d: s.slice(i * PART, (i + 1) * PART) });
  return out;
}

function sendOn(conn, msg) {
  if (!conn || !conn.open) return;
  for (const m of pieces(msg)) conn.send(m);
}

/** setzt Stücke wieder zusammen; gibt die fertige Nachricht oder null zurück */
function assembler() {
  const open = new Map();
  return (msg) => {
    if (msg.t !== '~p') return msg;
    const { id, i, n, d } = msg;
    if (!Number.isInteger(n) || n < 1 || n > MAX_PARTS || !Number.isInteger(i) || i < 0 || i >= n || typeof d !== 'string') return null;
    let e = open.get(id);
    if (!e) {
      if (open.size > 8) open.delete(open.keys().next().value);
      e = { n, got: 0, parts: new Array(n) };
      open.set(id, e);
    }
    if (e.n !== n || e.parts[i] != null) return null;
    e.parts[i] = d; e.got++;
    if (e.got < n) return null;
    open.delete(id);
    try { return JSON.parse(e.parts.join('')); } catch { return null; }
  };
}

function randomCode(n = 5) {
  let s = '';
  const a = new Uint32Array(n);
  (window.crypto || window.msCrypto).getRandomValues(a);
  for (let i = 0; i < n; i++) s += CODE_CHARS[a[i] % CODE_CHARS.length];
  return s;
}

export function netErrorText(err) {
  const t = err && err.type;
  switch (t) {
    case 'peer-unavailable': return 'Raum nicht gefunden. Stimmt der Code?';
    case 'network': case 'server-error': case 'socket-error': case 'socket-closed':
      return 'Keine Verbindung zum Vermittlungs-Server (PeerJS). Internet prüfen oder später erneut versuchen.';
    case 'browser-incompatible': return 'Dieser Browser unterstützt kein WebRTC.';
    case 'unavailable-id': return 'Raum-Code ist schon vergeben – bitte erneut versuchen.';
    case 'disconnected': return 'Verbindung getrennt.';
    default:
      if (err && err.message === 'timeout') return 'Zeitüberschreitung beim Verbinden.';
      return (err && err.message) || 'Unbekannter Netzwerkfehler.';
  }
}

/** Dünne Schicht über PeerJS: Host = Stern-Mittelpunkt, Clients verbinden sich zum Host */
export class Net {
  constructor() {
    this.peer = null;
    this.isHost = false;
    this.conns = new Map();
    this.hostConn = null;
    this.handlers = {};
    this.code = null;
    this.nextId = 1;
  }

  static available() {
    return typeof window.Peer === 'function' && typeof window.RTCPeerConnection !== 'undefined';
  }

  on(type, fn) { (this.handlers[type] ||= []).push(fn); }
  emit(type, ...args) { (this.handlers[type] || []).forEach((f) => { try { f(...args); } catch (e) { console.error(e); } }); }

  peerOptions() {
    const o = { debug: 0 };
    let srv = CONFIG.PEER_SERVER;
    try {
      const p = new URLSearchParams(location.search).get('peer');
      if (p) {
        const [host, port] = p.split(':');
        const pt = +port || 443;
        srv = { host, port: pt, path: '/', secure: pt === 443 };
      }
    } catch { /* egal */ }
    if (srv) Object.assign(o, srv);
    return o;
  }

  host() {
    return new Promise((resolve, reject) => {
      let tries = 0;
      const attempt = () => {
        const code = randomCode(5);
        let peer;
        try { peer = new window.Peer(CONFIG.PEER_PREFIX + code, this.peerOptions()); } catch (e) { reject(e); return; }
        let opened = false;
        const to = setTimeout(() => { if (!opened) { peer.destroy(); reject(new Error('timeout')); } }, 15000);
        peer.on('open', () => {
          opened = true; clearTimeout(to);
          this.peer = peer; this.isHost = true; this.code = code;
          resolve(code);
        });
        peer.on('error', (err) => {
          if (!opened) {
            clearTimeout(to);
            peer.destroy();
            if (err.type === 'unavailable-id' && tries++ < 5) { attempt(); return; }
            reject(err);
            return;
          }
          this.emit('error', err);
        });
        peer.on('connection', (conn) => this.accept(conn));
        peer.on('disconnected', () => { if (this.peer === peer && !peer.destroyed) { try { peer.reconnect(); } catch { /* egal */ } } });
      };
      attempt();
    });
  }

  accept(conn) {
    conn.on('open', () => {
      if (this.conns.size >= CONFIG.MAX_PLAYERS - 1) {
        conn.send({ t: 'reject', reason: 'Der Raum ist voll.' });
        setTimeout(() => conn.close(), 400);
        return;
      }
      const id = this.nextId++;
      this.conns.set(id, conn);
      const join = assembler();
      conn.on('data', (raw) => { const msg = raw && typeof raw === 'object' ? join(raw) : null; if (msg && typeof msg === 'object') this.emit('message', msg, id); });
      conn.on('close', () => {
        if (this.conns.get(id) === conn) { this.conns.delete(id); this.emit('leave', id); }
      });
      conn.on('error', (e) => console.warn('Verbindung zu Spieler', id, e && e.type, e && e.message));
      this.emit('join', id);
    });
  }

  join(code) {
    return new Promise((resolve, reject) => {
      let peer;
      try { peer = new window.Peer(this.peerOptions()); } catch (e) { reject(e); return; }
      let done = false;
      const fail = (err) => { if (done) return; done = true; clearTimeout(to); peer.destroy(); reject(err); };
      const to = setTimeout(() => fail(new Error('timeout')), 16000);
      peer.on('open', () => {
        const conn = peer.connect(CONFIG.PEER_PREFIX + code.toUpperCase(), { reliable: true, serialization: 'json' });
        conn.on('open', () => {
          if (done) return;
          done = true; clearTimeout(to);
          this.peer = peer; this.hostConn = conn; this.isHost = false; this.code = code.toUpperCase();
          resolve();
        });
        const join = assembler();
        conn.on('data', (raw) => { const msg = raw && typeof raw === 'object' ? join(raw) : null; if (msg && typeof msg === 'object') this.emit('message', msg, 0); });
        conn.on('close', () => { if (this.hostConn === conn) this.emit('hostLost'); });
        conn.on('error', (e) => console.warn('Verbindung zum Host', e && e.type, e && e.message));
      });
      peer.on('error', (err) => {
        if (!done) fail(err);
        else this.emit('error', err);
      });
      peer.on('disconnected', () => { if (this.peer === peer && !peer.destroyed) { try { peer.reconnect(); } catch { /* egal */ } } });
    });
  }

  send(msg) { sendOn(this.hostConn, msg); }
  sendTo(id, msg) { sendOn(this.conns.get(id), msg); }
  broadcast(msg, except = -1) { for (const [id, c] of this.conns) if (id !== except) sendOn(c, msg); }

  get active() { return !!this.peer && !this.peer.destroyed; }

  close() {
    const p = this.peer;
    this.peer = null; this.hostConn = null; this.conns.clear(); this.isHost = false; this.code = null; this.nextId = 1;
    if (p) { try { p.destroy(); } catch { /* egal */ } }
  }
}

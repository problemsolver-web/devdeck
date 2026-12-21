// DevDeck Pairing Service — DevDeck's OWN local pairing, not Muse's.
//
// Why this file exists: on macOS, some AI apps pair the desktop app with a
// cloud agent so the agent can work on that Mac. There is no equivalent
// Windows pairing service shipped by Muse, and DevDeck does not include,
// connect to, or imitate Muse's proprietary cloud infrastructure.
//
// Instead, DevDeck ships its own local pairing service for Windows. It does
// the same *job* locally: a remote client (another program on this PC, or a
// future agent client the user runs) proves it knows the 6-digit pairing
// code shown in DevDeck, receives the long-lived bridge token once, and
// then uses that token to call the localhost bridge (127.0.0.1:49200).
// Everything stays on this PC. No DevDeck code ever talks to Muse servers.
//
// This module is pure Node (no Electron dependency) so it can be checked
// and tested on its own. The store object is the JSON object main.js keeps
// in devdeck-store.json; callers pass it in and persist it themselves.
const crypto = require('crypto');

function generateDeviceId() {
  return 'devdeck-' + crypto.randomBytes(6).toString('hex');
}

function generatePairingCode() {
  // 6 digits, never starting with 0 so it is easy to read out loud.
  const n = 100000 + crypto.randomInt(900000);
  return String(n);
}

function formatPairingCode(code) {
  const c = String(code || '');
  return c.length === 6 ? c.slice(0, 3) + '-' + c.slice(3) : c;
}

function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

function maskToken(token) {
  const t = String(token || '');
  if (t.length < 8) return '••••••••';
  return t.slice(0, 4) + '…' + t.slice(-4);
}

function ensurePairing(store) {
  if (!store.pairing || typeof store.pairing !== 'object' || Array.isArray(store.pairing)) store.pairing = {};
  const p = store.pairing;
  if (!Number.isFinite(p.failedAttempts) || p.failedAttempts < 0) p.failedAttempts = 0;
  if (!Number.isFinite(p.lockedUntil) || p.lockedUntil < 0) p.lockedUntil = 0;
  if (typeof p.deviceId !== 'string' || !p.deviceId) p.deviceId = generateDeviceId();
  if (typeof p.pairingCode !== 'string' || !p.pairingCode) p.pairingCode = generatePairingCode();
  if (typeof p.token !== 'string' || !p.token) p.token = generateToken();
  if (!p.createdAt) p.createdAt = new Date().toISOString();
  if (!Array.isArray(p.pairedClients)) p.pairedClients = [];
  return p;
}

function rotatePairingCode(store) {
  const p = ensurePairing(store);
  p.pairingCode = generatePairingCode();
  p.codeRotatedAt = new Date().toISOString();
  return p;
}

function rotateToken(store) {
  const p = ensurePairing(store);
  p.token = generateToken();
  p.tokenRotatedAt = new Date().toISOString();
  // Old client tokens stop working immediately; paired clients must pair again.
  p.pairedClients = [];
  return p;
}

function revokePairing(store) {
  const p = ensurePairing(store);
  p.token = generateToken();
  p.pairingCode = generatePairingCode();
  p.pairedClients = [];
  p.revokedAt = new Date().toISOString();
  return p;
}

// A remote client presents the 6-digit code once. On success it receives
// the long-lived bridge token, the code is rotated so it cannot be reused,
// and the client is recorded. Returns { ok, token, client } or { ok:false, error }.
// v1.0: brute-force protection. After 5 wrong codes the pairing
// endpoint locks for 60 seconds. The lock is stored with the pairing
// record so it survives a restart; a correct code resets the count.
const PAIR_MAX_ATTEMPTS = 5;
const PAIR_LOCK_MS = 60000;
function pairWithCode(store, code, clientName) {
  const p = ensurePairing(store);
  if (p.lockedUntil && Date.now() < p.lockedUntil) {
    const waitS = Math.ceil((p.lockedUntil - Date.now()) / 1000);
    return { ok: false, error: 'Too many incorrect pairing attempts. Try again in ' + waitS + 's.', locked: true };
  }
  const supplied = String(code || '').replace(/[^0-9]/g, '');
  if (!supplied || supplied !== String(p.pairingCode)) {
    p.failedAttempts = (p.failedAttempts || 0) + 1;
    if (p.failedAttempts >= PAIR_MAX_ATTEMPTS) {
      p.lockedUntil = Date.now() + PAIR_LOCK_MS;
      p.failedAttempts = 0;
      return { ok: false, error: 'Too many incorrect pairing attempts. Pairing is locked for 60 seconds.', locked: true };
    }
    return { ok: false, error: 'Incorrect pairing code.' };
  }
  p.failedAttempts = 0;
  p.lockedUntil = 0;
  const client = {
    name: String(clientName || 'Unnamed client').slice(0, 80),
    pairedAt: new Date().toISOString(),
    tokenPrefix: p.token.slice(0, 8)
  };
  p.pairedClients.push(client);
  if (p.pairedClients.length > 20) p.pairedClients = p.pairedClients.slice(-20);
  const token = p.token;
  // Rotate the code after a successful pairing so a seen code is useless.
  p.pairingCode = generatePairingCode();
  p.codeRotatedAt = new Date().toISOString();
  return { ok: true, token, client, deviceId: p.deviceId };
}

function checkToken(store, supplied) {
  const p = ensurePairing(store);
  const token = String(supplied || '');
  if (!token || token.length !== p.token.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(p.token));
  } catch {
    return false;
  }
}

// v1.8.0: WebSocket token, without putting it in the URL. A token in
// a query string lands in logs and shell history. Clients should
// authenticate with the Sec-WebSocket-Protocol subprotocol instead:
//   new WebSocket(url, 'devdeck.' + token)
// The query string (`?token=…`) still works, for older clients — it
// is checked last, and the docs call it deprecated. Returns the
// token found, or ''.
function extractWsToken(req) {
  const r = req || {};
  const headers = r.headers || {};
  const protos = String(headers['sec-websocket-protocol'] || headers['Sec-WebSocket-Protocol'] || '');
  for (const proto of protos.split(',')) {
    const p = proto.trim();
    if (p.startsWith('devdeck.')) return p.slice('devdeck.'.length);
  }
  try {
    const url = new URL(String(r.url || '/'), 'http://127.0.0.1');
    return url.searchParams.get('token') || '';
  } catch {
    return '';
  }
}

module.exports = {
  generateDeviceId,
  generatePairingCode,
  formatPairingCode,
  generateToken,
  maskToken,
  ensurePairing,
  rotatePairingCode,
  rotateToken,
  revokePairing,
  pairWithCode,
  PAIR_MAX_ATTEMPTS,
  PAIR_LOCK_MS,
  checkToken,
  extractWsToken
};

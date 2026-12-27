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
// code shown in DevDeck, receives its own per-client bridge token once, and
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

const PAIR_CODE_TTL_MS = 10 * 60 * 1000; // pairing codes live 10 minutes
function freshCode(p) {
  p.pairingCode = generatePairingCode();
  p.codeRotatedAt = new Date().toISOString();
  p.codeExpiresAt = Date.now() + PAIR_CODE_TTL_MS;
}
function codeExpired(p) {
  return !Number.isFinite(p.codeExpiresAt) || Date.now() > p.codeExpiresAt;
}
function ensurePairing(store) {
  if (!store.pairing || typeof store.pairing !== 'object' || Array.isArray(store.pairing)) store.pairing = {};
  const p = store.pairing;
  if (!Number.isFinite(p.failedAttempts) || p.failedAttempts < 0) p.failedAttempts = 0;
  if (!Number.isFinite(p.lockedUntil) || p.lockedUntil < 0) p.lockedUntil = 0;
  if (!Number.isFinite(p.lockCount) || p.lockCount < 0) p.lockCount = 0;
  if (typeof p.deviceId !== 'string' || !p.deviceId) p.deviceId = generateDeviceId();
  // Legacy stores have a code with no expiry: start its 10-minute
  // clock now rather than leaving a never-expiring code in place.
  if (typeof p.pairingCode !== 'string' || !p.pairingCode) freshCode(p);
  else if (!Number.isFinite(p.codeExpiresAt)) p.codeExpiresAt = Date.now() + PAIR_CODE_TTL_MS;
  if (typeof p.token !== 'string' || !p.token) p.token = generateToken();
  if (!p.createdAt) p.createdAt = new Date().toISOString();
  if (!Array.isArray(p.pairedClients)) p.pairedClients = [];
  return p;
}

function rotatePairingCode(store) {
  const p = ensurePairing(store);
  freshCode(p);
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
  freshCode(p);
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
const PAIR_LOCK_MAX_MS = 15 * 60 * 1000;
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}
function pairWithCode(store, code, clientName) {
  const p = ensurePairing(store);
  if (p.lockedUntil && Date.now() < p.lockedUntil) {
    const waitS = Math.ceil((p.lockedUntil - Date.now()) / 1000);
    return { ok: false, error: 'Too many incorrect pairing attempts. Try again in ' + waitS + 's.', locked: true };
  }
  if (codeExpired(p)) {
    // Rotate on expiry so the brute-force window resets and the
    // next code the user reveals is fresh.
    freshCode(p);
    return { ok: false, error: 'That pairing code has expired (codes last 10 minutes). Reveal the new code in DevDeck Settings > Bridge and try again.', expired: true };
  }
  const supplied = String(code || '').replace(/[^0-9]/g, '');
  const expected = String(p.pairingCode);
  const match = supplied.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
  if (!match) {
    p.failedAttempts = (p.failedAttempts || 0) + 1;
    if (p.failedAttempts >= PAIR_MAX_ATTEMPTS) {
      // Exponential backoff: 60s, 5m, then capped at 15m. lockCount
      // only resets on a successful pairing.
      const lockMs = Math.min(PAIR_LOCK_MS * Math.pow(5, p.lockCount || 0), PAIR_LOCK_MAX_MS);
      p.lockedUntil = Date.now() + lockMs;
      p.lockCount = (p.lockCount || 0) + 1;
      p.failedAttempts = 0;
      return { ok: false, error: 'Too many incorrect pairing attempts. Pairing is locked for ' + Math.round(lockMs / 1000) + ' seconds.', locked: true };
    }
    return { ok: false, error: 'Incorrect pairing code.' };
  }
  p.failedAttempts = 0;
  p.lockedUntil = 0;
  p.lockCount = 0;
  // Per-client token: each paired client gets its OWN token, stored
  // only as a SHA-256 hash, so one client can be revoked without
  // disturbing the others and a leaked store file holds no usable
  // client token. The master token is never handed to a client.
  const clientToken = generateToken();
  const client = {
    id: crypto.randomBytes(8).toString('hex'),
    name: String(clientName || 'Unnamed client').slice(0, 80),
    pairedAt: new Date().toISOString(),
    tokenHash: hashToken(clientToken)
  };
  p.pairedClients.push(client);
  if (p.pairedClients.length > 20) p.pairedClients = p.pairedClients.slice(-20);
  freshCode(p);
  return { ok: true, token: clientToken, client: { id: client.id, name: client.name, pairedAt: client.pairedAt }, deviceId: p.deviceId };
}

function revokeClient(store, clientId) {
  const p = ensurePairing(store);
  const before = p.pairedClients.length;
  p.pairedClients = p.pairedClients.filter((c) => c && c.id !== String(clientId || ''));
  return p.pairedClients.length !== before;
}

// Identify a presented token: the master token (Settings > Copy
// token, for the user's own scripts) or a per-client token issued
// at pairing. Returns { kind: 'master' } | { kind: 'client', id,
// name } | null. Comparisons are constant-time.
function identifyToken(store, supplied) {
  const p = ensurePairing(store);
  const token = String(supplied || '');
  if (!token) return null;
  if (token.length === p.token.length) {
    try {
      if (crypto.timingSafeEqual(Buffer.from(token), Buffer.from(p.token))) return { kind: 'master' };
    } catch { /* fall through to client check */ }
  }
  const hash = Buffer.from(hashToken(token));
  for (const c of p.pairedClients) {
    if (!c || typeof c.tokenHash !== 'string' || c.tokenHash.length !== hash.length) continue;
    try {
      if (crypto.timingSafeEqual(hash, Buffer.from(c.tokenHash))) return { kind: 'client', id: c.id, name: c.name };
    } catch { /* keep checking */ }
  }
  return null;
}
function checkToken(store, supplied) {
  return identifyToken(store, supplied) !== null;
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
  revokeClient,
  hashToken,
  codeExpired,
  PAIR_CODE_TTL_MS,
  PAIR_MAX_ATTEMPTS,
  PAIR_LOCK_MS,
  PAIR_LOCK_MAX_MS,
  identifyToken,
  checkToken,
  extractWsToken
};

// DevDeck tests — pairing (DevDeck Pairing Service).
// node:test, no framework. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const pairing = require('../pairing');

function freshStore() { return {}; }

test('pairing: correct code pairs, returns token, rotates code', () => {
  const store = freshStore();
  pairing.ensurePairing(store);
  const code = store.pairing.pairingCode;
  const res = pairing.pairWithCode(store, code, 'test-client');
  assert.equal(res.ok, true);
  // Per-client token: never the master token, stored only as a hash.
  assert.notEqual(res.token, store.pairing.token);
  assert.equal(pairing.checkToken(store, res.token), true);
  assert.ok(!JSON.stringify(store.pairing.pairedClients).includes(res.token));
  assert.notEqual(store.pairing.pairingCode, code, 'code must rotate after pairing');
  assert.equal(store.pairing.pairedClients.length, 1);
});

test('pairing: wrong code is rejected and does not rotate the code', () => {
  const store = freshStore();
  pairing.ensurePairing(store);
  const code = store.pairing.pairingCode;
  const res = pairing.pairWithCode(store, '000000', 'test-client');
  assert.equal(res.ok, false);
  assert.equal(store.pairing.pairingCode, code);
  assert.equal(store.pairing.pairedClients.length, 0);
});

test('pairing: formatted code (123-456) is accepted', () => {
  const store = freshStore();
  pairing.ensurePairing(store);
  const formatted = pairing.formatPairingCode(store.pairing.pairingCode);
  assert.match(formatted, /^\d{3}-\d{3}$/);
  assert.equal(pairing.pairWithCode(store, formatted, 'c').ok, true);
});

test('pairing: 5 wrong codes lock pairing for 60s, correct code then fails while locked', () => {
  const store = freshStore();
  pairing.ensurePairing(store);
  const code = store.pairing.pairingCode;
  for (let i = 0; i < 5; i++) {
    const res = pairing.pairWithCode(store, '000000', 'attacker');
    assert.equal(res.ok, false);
  }
  const locked = pairing.pairWithCode(store, code, 'legit');
  assert.equal(locked.ok, false);
  assert.equal(locked.locked, true);
  // After the lock expires, the original code works again.
  store.pairing.lockedUntil = Date.now() - 1;
  assert.equal(pairing.pairWithCode(store, code, 'legit').ok, true);
});

test('pairing: token check uses timing-safe compare; wrong token fails', () => {
  const store = freshStore();
  pairing.ensurePairing(store);
  assert.equal(pairing.checkToken(store, store.pairing.token), true);
  assert.equal(pairing.checkToken(store, '0'.repeat(64)), false);
  assert.equal(pairing.checkToken(store, ''), false);
  assert.equal(pairing.checkToken(store, store.pairing.token.slice(0, 10)), false);
});

test('pairing: rotating the token invalidates the old one and clears clients', () => {
  const store = freshStore();
  pairing.ensurePairing(store);
  const code = store.pairing.pairingCode;
  pairing.pairWithCode(store, code, 'c1');
  const oldToken = store.pairing.token;
  pairing.rotateToken(store);
  assert.notEqual(store.pairing.token, oldToken);
  assert.equal(pairing.checkToken(store, oldToken), false);
  assert.equal(pairing.checkToken(store, store.pairing.token), true);
  assert.equal(store.pairing.pairedClients.length, 0);
});

test('pairing: revoke rotates code and token and clears clients', () => {
  const store = freshStore();
  pairing.ensurePairing(store);
  const oldCode = store.pairing.pairingCode;
  const oldToken = store.pairing.token;
  pairing.pairWithCode(store, oldCode, 'c1');
  pairing.revokePairing(store);
  assert.notEqual(store.pairing.pairingCode, oldCode);
  assert.notEqual(store.pairing.token, oldToken);
  assert.equal(store.pairing.pairedClients.length, 0);
});

test('pairing: maskToken never leaks the full token', () => {
  const masked = pairing.maskToken('a'.repeat(64));
  assert.ok(!masked.includes('a'.repeat(10)));
  assert.ok(masked.includes('…'));
});

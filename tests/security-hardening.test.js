// DevDeck security-hardening regression tests.
// One test per audit fix: IPC trust boundary, native-confirmation
// gates, secrets never reaching the renderer, bridge Host/Origin,
// pairing expiry/backoff/per-client tokens, CSP, CI/release gates.
// Pure rules are tested directly; main.js wiring is asserted in
// source (Electron main is not importable in plain Node), labelled.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const security = require('../src/security');
const pairing = require('../pairing');
const ROOT = path.join(__dirname, '..');
const MAIN = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const PRELOAD = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
const RENDERER = fs.readFileSync(path.join(ROOT, 'src/renderer.js'), 'utf8');
const INDEX = fs.readFileSync(path.join(ROOT, 'src/index.html'), 'utf8');
// Normalize CRLF: Windows checkouts (core.autocrlf) rewrite line
// endings, and multi-line assertions below must hold there too —
// the release workflow runs this suite on windows-latest.
const CI = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');
const RELEASE = fs.readFileSync(path.join(ROOT, '.github/workflows/release.yml'), 'utf8').replace(/\r\n/g, '\n');

// --- IPC trust boundary (rule) ---
const MAIN_URL = 'file:///app/src/index.html';
function fakeEvent({ id = 1, url = MAIN_URL, parent = null, mainFrame = undefined } = {}) {
  const frame = { url, parent };
  return { sender: { id, mainFrame: mainFrame === undefined ? frame : mainFrame }, senderFrame: frame };
}
test('ipc: main window main frame at exact app URL is trusted', () => {
  assert.equal(security.isTrustedIpcSender(fakeEvent(), [{ webContentsId: 1, url: MAIN_URL }]), true);
});
test('ipc: other window, subframe, navigated page, missing frame all refused', () => {
  const trusted = [{ webContentsId: 1, url: MAIN_URL }];
  assert.equal(security.isTrustedIpcSender(fakeEvent({ id: 2 }), trusted), false, 'other window');
  assert.equal(security.isTrustedIpcSender(fakeEvent({ parent: {} }), trusted), false, 'subframe');
  assert.equal(security.isTrustedIpcSender(fakeEvent({ url: 'https://evil.example/' }), trusted), false, 'navigated');
  assert.equal(security.isTrustedIpcSender(fakeEvent({ url: MAIN_URL + '?x=1' }), trusted), false, 'query variant');
  assert.equal(security.isTrustedIpcSender({ sender: { id: 1 }, senderFrame: null }, trusted), false, 'no frame');
  assert.equal(security.isTrustedIpcSender(null, trusted), false);
  const ev = fakeEvent(); ev.sender.mainFrame = { url: MAIN_URL, parent: null };
  assert.equal(security.isTrustedIpcSender(ev, trusted), false, 'senderFrame is not mainFrame');
});
test('ipc: every handler goes through the guard (wiring)', () => {
  // Only the two wrapper definitions may touch ipcMain directly.
  assert.equal((MAIN.match(/ipcMain\.handle\(/g) || []).length, 1);
  assert.equal((MAIN.match(/ipcMain\.on\(/g) || []).length, 1);
  assert.ok((MAIN.match(/handleIpc\(/g) || []).length >= 55, 'all channels registered via handleIpc');
  assert.ok(MAIN.includes("const QUICK_CHANNELS = new Set(['quick:submit', 'quick:hide'])"), 'quick window limited to its channels');
  assert.ok(MAIN.includes("wc.on('will-navigate'"), 'will-navigate locked');
  assert.ok(MAIN.includes("wc.on('will-redirect'"), 'will-redirect locked');
  assert.ok(MAIN.includes("wc.on('will-attach-webview'"), 'webview attach denied');
  assert.ok(MAIN.includes('setPermissionRequestHandler((_wc, _permission, callback) => callback(false))'), 'permissions denied by default');
  assert.ok(MAIN.includes('setPermissionCheckHandler(() => false)'));
  assert.ok(MAIN.includes("return { action: 'deny' }"), 'window-open denied');
});

// --- Native confirmation gates (wiring) ---
test('gates: always-allow and widening need native dialog (wiring)', () => {
  assert.ok(MAIN.includes('dialog.showMessageBox'), 'native dialog used');
  assert.ok(MAIN.includes("confirmNative('Always allow for this session?'"), 'always-allow gated');
  assert.ok(MAIN.includes("confirmNative('Widen PC Access?'"), 'pc widening gated');
  assert.ok(MAIN.includes("confirmNative('Widen Bridge access?'"), 'bridge widening gated');
  assert.ok(MAIN.includes("confirmNative('Register MCP server command?'"), 'MCP register gated');
  assert.ok(MAIN.includes("confirmNative('Run MCP tool?'"), 'MCP execute gated');
  assert.ok(MAIN.includes("confirmNative('Send your API key to a new provider?'"), 'new provider origin gated');
});
test('gates: widening detection (rule)', () => {
  const cur = { allowShell: false, approvals: { read: 'allow', edit: 'ask', run: 'deny' }, allowedFolders: ['C:\\Users\\x\\Desktop'], allowedApps: ['notepad'], sandboxMode: 'windows-sandbox' };
  assert.deepEqual(security.pcSettingsWidening(cur, cur), []);
  const widened = security.pcSettingsWidening(cur, { ...cur, allowShell: true, approvals: { ...cur.approvals, run: 'allow' }, allowedFolders: [...cur.allowedFolders, 'C:\\'], sandboxMode: 'workspace' });
  assert.equal(widened.length, 4);
  // Narrowing is not widening.
  assert.deepEqual(security.pcSettingsWidening(cur, { ...cur, approvals: { ...cur.approvals, read: 'deny' }, allowedFolders: [] }), []);
  assert.equal(security.bridgeSettingsWidening({ allowRemoteCommands: false, autoApprovePaired: false }, { allowRemoteCommands: true, autoApprovePaired: true }).length, 2);
  assert.deepEqual(security.bridgeSettingsWidening({ allowRemoteCommands: true, autoApprovePaired: true }, { allowRemoteCommands: false, autoApprovePaired: false }), []);
});

// --- Secrets never reach the renderer ---
test('secrets: bridge status and secure-key carry no plaintext (wiring)', () => {
  const status = MAIN.slice(MAIN.indexOf('function getBridgeStatus()'), MAIN.indexOf('function readJsonBody'));
  assert.ok(!status.includes('pairingCode:'), 'no pairing code in status');
  assert.ok(!status.includes('pairingCodeRaw'), 'no raw code in status');
  assert.ok(!/token:\s*p\.token/.test(status), 'no master token in status');
  assert.ok(status.includes('tokenMasked'), 'masked token only');
  const getKey = MAIN.slice(MAIN.indexOf("handleIpc('secure-key:get', () =>"), MAIN.indexOf("handleIpc('secure-key:set'"));
  assert.ok(!/^\s+key:/m.test(getKey), 'secure-key:get returns no key field');
  assert.ok(getKey.includes('keyMasked'));
  assert.ok(!RENDERER.includes('settings.apiKey'), 'renderer never holds the API key');
  assert.ok(RENDERER.includes('settings.hasApiKey'), 'renderer holds status only');
  assert.ok(MAIN.includes("handleIpc('provider:chat'"), 'provider proxy in main');
  assert.ok(MAIN.includes("handleIpc('bridge:reveal-pairing-code'"), 'code revealed via native dialog');
  assert.ok(MAIN.includes('clipboard.writeText(p.token)'), 'token copied in main, not via renderer');
  // MCP secret args masked on the way to the renderer.
  assert.ok(MAIN.includes("redact.looksLikeSecret(String(a)) ? '••••••••' : a"));
});
test('secrets: provider base URL validation (rule)', () => {
  assert.equal(security.validateProviderBaseUrl('openai', 'https://api.openai.com/v1').ok, true);
  assert.equal(security.validateProviderBaseUrl('openai', 'http://evil.example/v1').ok, false, 'cleartext remote refused');
  assert.equal(security.validateProviderBaseUrl('openai', 'http://127.0.0.1:1234/v1').ok, true, 'local http allowed');
  assert.equal(security.validateProviderBaseUrl('ollama', 'https://evil.example').ok, false, 'ollama loopback only');
  assert.equal(security.validateProviderBaseUrl('openai', 'https://user:pass@api.openai.com/v1').ok, false, 'embedded credentials refused');
  assert.equal(security.validateProviderBaseUrl('openai', 'file:///etc/passwd').ok, false);
});

// --- Bridge Host/Origin (rule + wiring) ---
test('bridge: Host/Origin gate (rule)', () => {
  assert.equal(security.isLocalBridgeRequest({ host: '127.0.0.1:49200' }, 49200), true);
  assert.equal(security.isLocalBridgeRequest({ host: 'localhost:49200' }, 49200), true);
  assert.equal(security.isLocalBridgeRequest({ host: '[::1]:49200' }, 49200), true);
  assert.equal(security.isLocalBridgeRequest({ host: 'evil.example' }, 49200), false, 'rebinding Host refused');
  assert.equal(security.isLocalBridgeRequest({ host: '127.0.0.1.evil.example' }, 49200), false);
  assert.equal(security.isLocalBridgeRequest({ host: '127.0.0.1:9999' }, 49200), false, 'wrong port refused');
  assert.equal(security.isLocalBridgeRequest({}, 49200), false, 'missing Host refused');
  assert.equal(security.isLocalBridgeRequest({ host: '127.0.0.1:49200', origin: 'https://evil.example' }, 49200), false, 'cross-origin refused');
  assert.equal(security.isLocalBridgeRequest({ host: '127.0.0.1:49200', origin: 'http://127.0.0.1:49200' }, 49200), true);
  assert.equal(security.isLocalBridgeRequest({ host: '127.0.0.1:49200', 'sec-fetch-site': 'cross-site' }, 49200), false);
  assert.ok(MAIN.includes('security.isLocalBridgeRequest(req.headers, BRIDGE_PORT)'), 'HTTP gate wired');
  assert.ok(MAIN.includes('verifyClient'), 'WS upgrade gate wired');
});
test('bridge: /health is minimal (wiring)', () => {
  const health = MAIN.slice(MAIN.indexOf("url.pathname === '/health'"), MAIN.indexOf("url.pathname === '/api/pair'"));
  assert.ok(health.includes('sendJson(res, 200, { ok: true })'));
  assert.ok(!/sendJson\(res, 200, \{[^}]*version/.test(health), 'no version in health response');
});

// --- Pairing expiry, backoff, per-client tokens ---
test('pairing: code expires after TTL and rotates', () => {
  const store = {};
  pairing.ensurePairing(store);
  const code = store.pairing.pairingCode;
  store.pairing.codeExpiresAt = Date.now() - 1;
  const res = pairing.pairWithCode(store, code, 'late');
  assert.equal(res.ok, false);
  assert.equal(res.expired, true);
  assert.notEqual(store.pairing.pairingCode, code, 'expired code rotated');
  assert.ok(store.pairing.codeExpiresAt > Date.now(), 'fresh code has fresh expiry');
  assert.equal(pairing.PAIR_CODE_TTL_MS, 10 * 60 * 1000);
});
test('pairing: lockout backs off exponentially', () => {
  const store = {};
  pairing.ensurePairing(store);
  for (let i = 0; i < 5; i++) pairing.pairWithCode(store, '000000', 'attacker');
  const firstLock = store.pairing.lockedUntil - Date.now();
  assert.ok(firstLock > 50000 && firstLock <= 60000, 'first lock ~60s, got ' + firstLock);
  store.pairing.lockedUntil = Date.now() - 1;
  for (let i = 0; i < 5; i++) pairing.pairWithCode(store, '000000', 'attacker');
  const secondLock = store.pairing.lockedUntil - Date.now();
  assert.ok(secondLock > 240000, 'second lock backs off to ~5m, got ' + secondLock);
});
test('pairing: per-client tokens are independent and revocable', () => {
  const store = {};
  pairing.ensurePairing(store);
  const a = pairing.pairWithCode(store, store.pairing.pairingCode, 'client-a');
  const b = pairing.pairWithCode(store, store.pairing.pairingCode, 'client-b');
  assert.notEqual(a.token, b.token);
  assert.notEqual(a.token, store.pairing.token, 'client never gets master token');
  assert.equal(pairing.identifyToken(store, a.token).kind, 'client');
  assert.equal(pairing.identifyToken(store, store.pairing.token).kind, 'master');
  assert.equal(pairing.revokeClient(store, a.client.id), true);
  assert.equal(pairing.checkToken(store, a.token), false, 'revoked client locked out');
  assert.equal(pairing.checkToken(store, b.token), true, 'other client unaffected');
  assert.ok(MAIN.includes("url.pathname === '/api/revoke'"), 'self-revoke endpoint wired');
  assert.ok(MAIN.includes("handleIpc('bridge:revoke-client'"), 'UI revoke wired');
});
test('pairing: master token encrypted at rest when safeStorage available (wiring)', () => {
  assert.ok(MAIN.includes("toWrite.pairing.token = 'enc:' + safeStorage.encryptString(tok)"));
  assert.ok(MAIN.includes('safeStorage.decryptString(Buffer.from(tok.slice(4)'));
});

// --- CSP + preload surface ---
test('csp: renderer cannot connect anywhere; quick page has CSP', () => {
  assert.ok(INDEX.includes("connect-src 'none'"), 'connect-src none (provider calls go via main)');
  assert.ok(!INDEX.includes('connect-src https:'), 'broad connect-src gone');
  assert.ok(INDEX.includes("object-src 'none'") && INDEX.includes("base-uri 'none'"));
  const quick = fs.readFileSync(path.join(ROOT, 'src/quick.html'), 'utf8');
  assert.ok(quick.includes('Content-Security-Policy'));
  assert.ok(!quick.includes('<script>'), 'no inline script in quick.html');
});
test('preload: explicit surface, no generic invoke passthrough', () => {
  assert.ok(!PRELOAD.includes('ipcRenderer.invoke(channel'), 'no generic channel passthrough');
  assert.ok(!PRELOAD.includes('exposeInMainWorld(\'ipcRenderer\''), 'ipcRenderer itself not exposed');
  assert.equal((PRELOAD.match(/exposeInMainWorld/g) || []).length, 1, 'single exposed API object');
});

// --- Sensitive bridge reads + fuses ---
test('approvals: sensitive reads from paired clients ask first (wiring)', () => {
  assert.ok(MAIN.includes('SENSITIVE_READ_ACTIONS'));
  assert.ok(MAIN.includes("source !== 'assistant' && SENSITIVE_READ_ACTIONS.has(name)"));
});
test('fuses: afterPack flips runAsNode/nodeOptions/inspect off', () => {
  const hook = fs.readFileSync(path.join(ROOT, 'scripts/after-pack.js'), 'utf8');
  assert.ok(hook.includes('[FuseV1Options.RunAsNode]: false'));
  assert.ok(hook.includes('[FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false'));
  assert.ok(hook.includes('[FuseV1Options.EnableNodeCliInspectArguments]: false'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.build.afterPack, 'scripts/after-pack.js');
  assert.ok(pkg.devDependencies['@electron/fuses']);
});

// --- CI / release supply-chain gates ---
test('ci: SHA-pinned actions, least-privilege permissions, blocking audit, gitleaks', () => {
  for (const wf of [CI, RELEASE]) {
    const uses = wf.match(/uses: .+/g) || [];
    assert.ok(uses.length >= 2);
    for (const u of uses) assert.match(u, /@[0-9a-f]{40} #/, 'action must be SHA-pinned: ' + u);
    assert.ok(wf.includes('permissions:\n  contents: read'), 'least-privilege permissions');
  }
  assert.ok(CI.includes('npm audit --omit=dev --audit-level=high'), 'runtime audit present');
  const auditJob = CI.slice(CI.indexOf('  audit:'));
  assert.ok(!auditJob.slice(0, auditJob.indexOf('Audit runtime')).includes('continue-on-error'), 'audit job itself not report-only');
  assert.ok(CI.includes('gitleaks/gitleaks-action@'), 'secret scanning in CI');
  assert.ok(CI.includes('fetch-depth: 0'), 'gitleaks scans full history');
});
test('release: signing can actually run; SHA256SUMS generated after signing', () => {
  // Job-level env (step env is invisible to step if:) + cert decode.
  assert.ok(RELEASE.includes('CERT_PFX_BASE64: ${{ secrets.CERT_PFX_BASE64 }}'));
  assert.ok(RELEASE.includes('FromBase64String'), 'pfx decoded from secret');
  assert.ok(RELEASE.indexOf('Sign installer') < RELEASE.indexOf('Generate SHA256SUMS'), 'hash after signing');
  assert.ok(RELEASE.includes('SHA256SUMS.txt'));
  assert.ok(RELEASE.includes('signtool verify') || RELEASE.includes('& $signtool verify'), 'signature verified');
});
test('pr gate: CODEOWNERS + PR template security checklist exist', () => {
  const owners = fs.readFileSync(path.join(ROOT, '.github/CODEOWNERS'), 'utf8');
  for (const p of ['.github/workflows/', 'main.js', 'preload.js', 'pairing.js']) assert.ok(owners.includes(p), 'CODEOWNERS covers ' + p);
  const tpl = fs.readFileSync(path.join(ROOT, '.github/PULL_REQUEST_TEMPLATE.md'), 'utf8');
  assert.ok(tpl.includes('lockfile') && tpl.includes('install script'), 'template demands dependency audit');
});

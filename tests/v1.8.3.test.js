// v1.8.3 bug hunt regressions. Each test reproduces a bug found in the
// systematic audit beyond agent-loop/pc-task: security boundaries,
// false success, silent swallowing, settings corruption, races.
// main.js/renderer.js are Electron/DOM code, so their wiring is
// asserted on source (same pattern as security-proof.test.js); the
// pure modules are tested directly.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const policy = require('../src/pc-policy');
const sandbox = require('../src/sandbox');
const pairing = require('../pairing');
const tools = require('../src/tools');
const dataTools = require('../src/data-tools');
const bots = require('../src/bots');
const redact = require('../src/redact');
const github = require('../src/github');
const apiRequest = require('../src/api-request');
const checkpoints = require('../src/checkpoints');
const router = require('../src/router');
const screen = require('../src/screen');
const integrations = require('../src/integrations');
const prReview = require('../src/pr-review');
const workflows = require('../src/dev-workflows');

const MAIN = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const RENDERER = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer.js'), 'utf8');
const PRELOAD = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');

// ---------- pc-policy ----------
test('1.8.3 policy: resolveApp refuses prototype keys (allowlist bypass)', () => {
  for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
    assert.equal(policy.resolveApp(name).ok, false, name + ' must not resolve to an app');
  }
  assert.equal(policy.resolveApp('notepad').ok, true);
});

test('1.8.3 policy: isInside allows a child folder literally named ..foo', () => {
  assert.equal(policy.isInside('/allowed/..foo/file.txt', '/allowed'), true);
  assert.equal(policy.isInside('/allowed2/file.txt', '/allowed'), false);
  assert.equal(policy.isInside('/allowed/../etc/passwd', '/allowed'), false);
});

test('1.8.3 policy: executable check catches trailing dot/space and script types', () => {
  for (const p of ['C:\\Users\\x\\evil.exe.', 'C:\\Users\\x\\evil.exe ', 'C:\\Users\\x\\evil.hta',
    'C:\\Users\\x\\evil.js', 'C:\\Users\\x\\evil.jar', 'C:\\Users\\x\\evil.reg', 'C:\\Users\\x\\evil.url']) {
    assert.equal(policy.isExecutablePath(p), true, p);
  }
  assert.equal(policy.isExecutablePath('C:\\Users\\x\\notes.txt'), false);
  assert.equal(policy.isExecutablePath('C:\\Users\\x\\folder'), false);
});

test('1.8.3 policy: refused commands catch .exe and no-space variants', () => {
  for (const cmd of ['reg.exe delete HKLM\\Software\\X /f', 'del/f/s/q C:\\data', 'rmdir/s/q C:\\data',
    'format.com D:', 'erase /s C:\\data', 'Remove-Item -Recurse -Force C:\\data', 'Stop-Computer -Force']) {
    assert.ok(policy.refusedCommandReason(cmd), cmd + ' must be refused');
  }
  assert.equal(policy.refusedCommandReason('dir'), null);
  assert.equal(policy.refusedCommandReason('echo hello'), null);
});

test('1.8.3 sandbox: describe(constructor) is the default mode, not a function', () => {
  assert.equal(sandbox.describe('constructor').id, 'workspace');
  assert.equal(sandbox.describe('host').id, 'host');
});

// ---------- pairing ----------
test('1.8.3 pairing: corrupt store types are repaired, not crashed on', () => {
  const store = { pairing: 'garbage' };
  const p = pairing.ensurePairing(store);
  assert.equal(typeof p.token, 'string');
  assert.equal(pairing.checkToken(store, p.token), true);
  const store2 = { pairing: { token: 123, pairingCode: 456, failedAttempts: NaN, lockedUntil: 'x', pairedClients: 'no' } };
  const p2 = pairing.ensurePairing(store2);
  assert.equal(typeof p2.token, 'string');
  assert.equal(typeof p2.pairingCode, 'string');
  assert.equal(p2.failedAttempts, 0);
  assert.ok(Array.isArray(p2.pairedClients));
  // Lockout still engages after repair.
  for (let i = 0; i < 5; i++) pairing.pairWithCode(store2, '000000', 'x');
  assert.equal(pairing.pairWithCode(store2, p2.pairingCode, 'x').ok, false);
});

// ---------- tools ----------
test('1.8.3 tools: validateArgs rejects NaN/Infinity numbers', () => {
  const tool = tools.get('timer-set');
  assert.equal(tools.validateArgs(tool, { label: 'x', seconds: NaN }).ok, false);
  assert.equal(tools.validateArgs(tool, { label: 'x', seconds: Infinity }).ok, false);
  assert.equal(tools.validateArgs(tool, { label: 'x', seconds: 5 }).ok, true);
});

test('1.8.3 tools: isAllowedDomain handles trailing dots, rejects IPv6 literals', () => {
  assert.equal(tools.isAllowedDomain('https://example.com./x', ['example.com']), true);
  assert.equal(tools.isAllowedDomain('https://api.example.com/x', ['example.com.']), true);
  assert.equal(tools.isAllowedDomain('http://[::1]/x', ['::1']), false);
  assert.equal(tools.isAllowedDomain('https://example.com.evil.com/x', ['example.com']), false);
});

// ---------- data-tools ----------
test('1.8.3 data: jsonQuery does not leak prototype members', () => {
  assert.equal(dataTools.jsonQuery({}, 'constructor').ok, false);
  assert.equal(dataTools.jsonQuery({}, '__proto__').ok, false);
  assert.equal(dataTools.jsonQuery({ a: { b: 2 } }, 'a.b').value, 2);
});

test('1.8.3 data: diffLines of identical text with prototype words is empty', () => {
  const d = dataTools.diffLines('constructor\n__proto__\ntoString', 'constructor\n__proto__\ntoString');
  assert.equal(d.addedCount, 0);
  assert.equal(d.removedCount, 0);
  assert.equal(d.same, 3);
});

test('1.8.3 data: applySimplePatch handles new-file hunk (-0,0) and --- content lines', () => {
  const created = dataTools.applySimplePatch('', '@@ -0,0 +1,2 @@\n+one\n+two\n');
  assert.equal(created.ok, true, created.error);
  assert.equal(created.content, 'one\ntwo');
  const removed = dataTools.applySimplePatch('a\n-- comment\nb', '@@ -1,3 +1,2 @@\n a\n--- comment\n b\n');
  assert.equal(removed.ok, true, removed.error);
  assert.equal(removed.content, 'a\nb');
  const added = dataTools.applySimplePatch('a\nb', '@@ -1,2 +1,3 @@\n a\n+++ plus\n b\n');
  assert.equal(added.ok, true, added.error);
  assert.equal(added.content, 'a\n++ plus\nb');
});

test('1.8.3 data: matchRegexLines honours context 0; yaml __proto__ is a plain key', () => {
  const r = dataTools.matchRegexLines('a\nmatch\nb', /match/, 0);
  assert.equal(r.matches[0].contextBefore.length, 0);
  assert.equal(r.matches[0].contextAfter.length, 0);
  const y = dataTools.yamlParse('__proto__:\n  polluted: yes\nname: x');
  assert.equal(y.ok, true);
  assert.equal({}.polluted, undefined);
  assert.equal(y.value.name, 'x');
});

// ---------- bots / redact / github / api ----------
test('1.8.3 bots: @mention keeps multi-line text', () => {
  const m = bots.parseMention('@Coder fix this\nand also that');
  assert.equal(m.botId, 'coder');
  assert.equal(m.text, 'fix this\nand also that');
});

test('1.8.3 redact: JSON passwords, spaced assignments, URL userinfo, cookies', () => {
  assert.ok(!redact.redact('{"password":"hunter2secret"}').includes('hunter2secret'));
  assert.ok(!redact.redact('password = hunter2secret').includes('hunter2secret'));
  assert.ok(!redact.redact('https://user:hunter2secret@example.com/x').includes('hunter2secret'));
  assert.ok(!redact.redact('Cookie: session=abcdef123456').includes('abcdef123456'));
});

test('1.8.3 github: owner/repo dot-segments are refused', () => {
  const client = github.createClient({ token: 't', fetchImpl: async () => { throw new Error('must not fetch'); } });
  assert.throws(() => client.listIssues('..', 'user'), /Invalid GitHub owner/);
  assert.throws(() => client.listIssues('octo', '..'), /Invalid GitHub repo/);
  assert.throws(() => client.commentOnIssue('octo', 'repo', '0', 'hi'), /positive integer/);
});

test('1.8.3 api: history scrubs URL secrets; header redaction covers api-key variants', () => {
  const h = apiRequest.appendHistory([], { method: 'GET', url: 'https://api.example.com/x?api_key=supersecretvalue', headers: { 'Api-Key': 'supersecretvalue' }, body: '{"password":"hunter2secret"}', status: 200 });
  assert.ok(!JSON.stringify(h).includes('supersecretvalue'));
  assert.ok(!JSON.stringify(h).includes('hunter2secret'));
});

// ---------- checkpoints ----------
test('1.8.3 checkpoints: corrupt checkpoint file reads as null, not a crash', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devdeck-cp-'));
  const cpDir = checkpoints.checkpointDir(dir);
  fs.writeFileSync(path.join(cpDir, 'cp-bad.json'), '{not json');
  assert.equal(checkpoints.read(dir, 'cp-bad'), null);
});

// ---------- misc pure modules ----------
test('1.8.3 misc: prototype keys do not leak through lookup tables', () => {
  assert.equal(typeof router.describeProvider('constructor').cost, 'string');
  assert.equal(integrations.statusLabel('constructor'), 'constructor');
  assert.equal(screen.focusTargetFor({ name: 'Notepad', type: 'window' }, ['']).ok, false);
  const f = prReview.validateFindings([{ severity: 'nit', file: 'constructor', line: 1, message: 'x' }], { files: [] });
  assert.equal(f.invalid.length, 1);
  assert.equal(workflows.suggestCommitScope(['constructor/a.js', 'constructor/b.js', 'src/c.js']), 'constructor');
  const prev = workflows.assemblePreview([{ path: 'a.js', patch: '--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-old\n+new\n' }]);
  assert.equal(prev.files[0].added, 1);
  assert.equal(prev.files[0].removed, 1);
});

test('1.8.3 pr-review: added line starting ++ is content, not a file header', () => {
  const diff = 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1,2 +1,3 @@\n a\n+++ plus\n b\n';
  const parsed = prReview.parseDiff(diff);
  assert.equal(parsed.files[0].path, 'a.js');
  assert.equal(parsed.files[0].added, 1);
  assert.deepEqual(parsed.files[0].addedLines, [2]);
});

// ---------- providers (window scripts, loaded in a vm) ----------
function loadProviders(fetchImpl) {
  const window = {};
  const ctx = vm.createContext({ window, fetch: fetchImpl, localStorage: { getItem: () => null }, console, setTimeout, Promise });
  for (const f of ['provider.js', 'demo.js', 'openai.js', 'ollama.js', 'gemini.js', 'custom.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'providers', f), 'utf8'), ctx);
  }
  return window.DevDeckProviders;
}

test('1.8.3 providers: registry prototype keys fall back to demo', () => {
  const providers = loadProviders(async () => { throw new Error('no fetch'); });
  assert.equal(providers.get('constructor').id, 'demo');
  assert.equal(providers.has('toString'), false);
});

test('1.8.3 providers: ollama base URL must really be localhost', async () => {
  const seen = [];
  const providers = loadProviders(async (url) => {
    seen.push(url);
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'hi' } }] }) };
  });
  const ollama = providers.get('ollama');
  await ollama.chat([{ role: 'user', content: 'x' }], { baseUrl: 'https://localhost.evil.example/v1' });
  await ollama.chat([{ role: 'user', content: 'x' }], { baseUrl: 'http://127.0.0.1@evil.example/v1' });
  assert.ok(seen.every((u) => u.startsWith('http://127.0.0.1:11434/')), 'chat must not leave the PC: ' + seen.join(', '));
});

test('1.8.3 providers: malformed tool calls do not crash; gemini streams words', async () => {
  const providers = loadProviders(async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: 'hello world again', tool_calls: [{ id: '1' }, { id: '2', function: { name: 'x', arguments: '5' } }] } }], usage: {} })
  }));
  const openai = providers.get('openai');
  const out = await openai.chat([], { apiKey: 'k', tools: [{ id: 'x' }] });
  assert.equal(out.toolCalls.length, 1);
  assert.equal(out.toolCalls[0].name, 'x');
  assert.equal(typeof out.toolCalls[0].args, 'object');
  const chunks = [];
  const gemini = providers.get('gemini');
  await gemini.chat([], { apiKey: 'k', onToken: (c) => chunks.push(c) });
  assert.ok(chunks.length > 1, 'gemini reply should type out in pieces, got ' + chunks.length);
});

// ---------- MCP client race ----------
test('1.8.3 mcp: listTools during start waits for initialize', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devdeck-mcp-'));
  const serverFile = path.join(dir, 'server.js');
  fs.writeFileSync(serverFile, `
    const rl = require('readline').createInterface({ input: process.stdin });
    rl.on('line', (line) => {
      const msg = JSON.parse(line);
      if (msg.method === 'initialize') setTimeout(() => { global.__inited = true; process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\\n'); }, 150);
      if (msg.method === 'tools/list') {
        if (!global.__inited) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'tools/list before initialize completed' } }) + '\\n');
        else process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 't' }] } }) + '\\n');
      }
    });`);
  const { McpClient } = require('../src/mcp-client');
  const client = new McpClient({ command: process.execPath, args: [serverFile] });
  try {
    const starting = client.start(5000);
    const toolsPromise = client.listTools(5000);
    await starting;
    const list = await toolsPromise;
    assert.equal(list[0].name, 't');
  } finally { client.stop(); }
});

// ---------- main.js wiring ----------
test('1.8.3 main: bridge cannot spoof the assistant source', () => {
  assert.ok(!MAIN.includes("x-devdeck-client"), 'main must not trust a client-supplied assistant header');
  assert.ok(!RENDERER.includes('X-DevDeck-Client'), 'renderer assistant path is IPC, not a spoofable header');
});

test('1.8.3 main: always-allow only on approve; ask enforced for every category', () => {
  assert.ok(MAIN.includes('v.approved && v.alwaysAllow'), 'denying with the box ticked must not enable always-allow');
  assert.ok(MAIN.includes("getApprovals()[category] === 'ask'"), 'ask must apply to read/network/appControl too');
  assert.ok(!MAIN.includes("category === 'edit' || category === 'run'"), 'old edit/run-only ask gate must be gone');
});

test('1.8.3 main: sandbox mode refuses code-running actions, not just run-command', () => {
  assert.ok(MAIN.includes('CODE_EXEC_ACTIONS'));
  for (const a of ['run-tests', 'lint-run', 'git-commit', 'git-merge']) assert.ok(MAIN.includes("'" + a + "'"), a);
});

test('1.8.3 main: generic store cannot read or delete secrets/settings', () => {
  assert.ok(MAIN.includes('STORE_GET_ALLOWLIST') || MAIN.includes('STORE_SET_ALLOWLIST.has(String(key))'));
  assert.ok(!MAIN.includes('return key ? store[key] : store'), 'store:get must not dump the whole store');
});

test('1.8.3 main: external links restricted to http/https/mailto', () => {
  assert.ok(MAIN.includes("['http:', 'https:', 'mailto:']"));
});

test('1.8.3 main: checkpoint restore IPC goes through the approval path', () => {
  assert.ok(MAIN.includes("executePcAction('checkpoint-restore'"));
});

test('1.8.3 main: MCP IPC only runs configured servers', () => {
  assert.ok(MAIN.includes('configuredMcpServer'));
});

test('1.8.3 main: search does not follow symlinks out of allowed folders', () => {
  assert.ok(MAIN.includes('isSymbolicLink'));
});

test('1.8.3 main: non-zero command/test exit is a failure, open-app does not wait for exit', () => {
  const runCase = MAIN.slice(MAIN.indexOf("case 'run-command'"), MAIN.indexOf("case 'folder-tree'"));
  assert.ok(runCase.includes("ok: false, error: 'Command exited with code"), 'run-command must not report ok on failure');
  assert.ok(!runCase.includes('exitCode: err ? err.code : 0'));
  assert.ok(MAIN.includes('spawn(exe'), 'open-app should spawn detached');
  assert.ok(!MAIN.includes('execFile(exe'), 'open-app must not wait for the app to close');
});

test('1.8.3 main: store writes are atomic and corrupt shapes are repaired', () => {
  assert.ok(MAIN.includes('renameSync'), 'writeStore must write tmp + rename');
  assert.ok(MAIN.includes('Array.isArray(parsed)'), 'readStore must reject non-object JSON');
});

test('1.8.3 main: empty allowed-apps stays empty; approvals values validated', () => {
  assert.ok(!MAIN.includes('saved.allowedApps.length'), 'unchecking every app must not re-enable all');
  assert.ok(MAIN.includes('validApproval'), 'approval values must be allow/ask/deny or the default');
});

test('1.8.3 main: token rotation disconnects WebSocket clients', () => {
  assert.ok((MAIN.match(/closeWsClients\(\)/g) || []).length >= 3, 'rotate + revoke must close WS clients');
});

test('1.8.3 main: bridge body reader resolves on oversize/error', () => {
  assert.ok(MAIN.includes('Buffer.concat'));
  assert.ok(MAIN.includes("req.on('error'"));
});

test('1.8.3 main: zip output is the checked path and never overwrites silently', () => {
  const zipCase = MAIN.slice(MAIN.indexOf("case 'zip-create'"), MAIN.indexOf("case 'apply-patch'"));
  assert.ok(zipCase.includes('checkTo.resolved'), 'archive must be written to the checked/resolved path');
  assert.ok(zipCase.includes('already exists'), 'archive must not silently overwrite');
});

test('1.8.3 main: git-add uses -- separator; approval detail is not silently truncated', () => {
  assert.ok(MAIN.includes("['add', '--']") || MAIN.includes("'add', '--'"));
  assert.ok(MAIN.includes('truncated for display') || MAIN.includes('more chars'));
});

// ---------- renderer wiring ----------
test('1.8.3 renderer: @bot mention works outside the spend-cap branch', () => {
  const mentionAt = RENDERER.indexOf('parseMention(input)');
  const capAt = RENDERER.indexOf('costState.spend >=');
  assert.ok(mentionAt > 0 && capAt > 0 && mentionAt < capAt, 'mention parsing must not live inside the spend-cap if');
});

test('1.8.3 renderer: sendMessage always resets the sending flag', () => {
  assert.ok(RENDERER.includes('finally'), 'sendMessage needs try/finally so a throw cannot wedge the composer');
});

test('1.8.3 renderer: local high-risk tools ask for approval', () => {
  const at = RENDERER.indexOf("tool.execution === 'local'");
  const slice = RENDERER.slice(at, at + 900);
  assert.ok(slice.includes('showConfirm') || slice.includes('requiresApproval'), 'mcp-call-tool / routine-run must confirm');
});

test('1.8.3 renderer: expired queued approvals are dropped; revoke syncs main', () => {
  assert.ok(RENDERER.includes('confirmQueue = confirmQueue.filter'));
  assert.ok(PRELOAD.includes('setAlwaysAllow'));
  assert.ok(RENDERER.includes('setAlwaysAllow(false)'));
});

test('1.8.3 renderer: temperature 0 survives; approvals load from main', () => {
  assert.ok(!RENDERER.includes("parseFloat($('temperatureInput').value) || 0.7"));
  assert.ok(RENDERER.includes('loadApprovalsFromMain'));
});

test('1.8.3 renderer: schedule validation and routine overlap guard', () => {
  assert.ok(RENDERER.includes('routineRunning'));
  assert.ok(/minutes < 1|minutes >= 1/.test(RENDERER));
});

// ---------- second-pass siblings ----------
test('1.8.3 router: private/local ollama does not inherit a cloud model name', () => {
  const pick = router.pick({ text: 'my password diary', settings: { provider: 'openai', model: 'gpt-4o-mini', routerMode: 'auto' } });
  assert.equal(pick.primary, 'ollama');
  assert.notEqual(pick.model, 'gpt-4o-mini');
  const local = router.pick({ text: 'hello there friend', settings: { provider: 'gemini', model: 'gemini-3.8-flash', routerMode: 'local' } });
  assert.equal(local.primary, 'ollama');
  assert.notEqual(local.model, 'gemini-3.8-flash');
});

test('1.8.3 data: yaml duplicate keys error; stripHtml drops unclosed script', () => {
  assert.equal(dataTools.yamlParse('a: 1\na: 2').ok, false);
  assert.ok(!dataTools.stripHtml('<p>hi</p><script>alert(1)').includes('alert'));
});

test('1.8.3 main: bridge null/array JSON body and WS null frame cannot crash handlers', () => {
  assert.ok(MAIN.includes('Array.isArray(parsedBody)'));
  assert.ok(MAIN.includes("typeof msg !== 'object'"));
});

test('1.8.3 renderer: agent-loop fallback never re-runs after tools executed', () => {
  assert.ok(RENDERER.includes('toolsExecuted'));
});

test('1.8.3 renderer: corrupt localStorage shapes are filtered on load', () => {
  assert.ok(RENDERER.includes('validChat'));
  assert.ok(RENDERER.includes('validRoutine'));
});

test('1.8.3 main: checkpoint failure is surfaced, not silent', () => {
  assert.ok(MAIN.includes('checkpoint could not be taken'));
});

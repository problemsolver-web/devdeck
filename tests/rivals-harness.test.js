// Tests for the rivals harness (benchmarks/rivals/).
// All offline: the model client is tested against a local stub
// HTTP server, the executor against scratch dirs, the scorers
// against canned traces. No key, no network, no benchmark data.
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const test = require('node:test');

const modelClient = require('../benchmarks/rivals/lib/model');
const loaders = require('../benchmarks/rivals/lib/loaders');
const scorers = require('../benchmarks/rivals/lib/scorers');
const agent = require('../benchmarks/rivals/lib/agent');
const { Executor } = require('../benchmarks/rivals/lib/executor');

function scratch() { return fs.mkdtempSync(path.join(os.tmpdir(), 'devdeck-rivals-test-')); }

test('model client: configFromEnv defaults to openai/gpt-4o-mini with no key', () => {
  const cfg = modelClient.configFromEnv({ DEVDECK_MODEL_PROVIDER: '', DEVDECK_MODEL: '' });
  assert.equal(cfg.provider, 'openai');
  assert.equal(cfg.model, 'gpt-4o-mini');
  assert.equal(cfg.apiKey, '');
  assert.equal(cfg.costUsd, undefined);
});

test('model client: preflight refuses to run without a key and says so', async () => {
  const cfg = modelClient.configFromEnv({ DEVDECK_MODEL_PROVIDER: 'openai', DEVDECK_MODEL_API_KEY: '' });
  const pre = await modelClient.preflight(cfg);
  assert.equal(pre.configured, false);
  assert.match(pre.reason, /No model API key/);
});

test('model client: preflight reports Ollama unreachable (no server here)', async () => {
  // Port 9 (discard) never listens, so this tests "unreachable" even
  // on a machine where Ollama is actually running on 11434.
  const cfg = modelClient.configFromEnv({ DEVDECK_MODEL_PROVIDER: 'ollama', DEVDECK_MODEL_BASE_URL: 'http://127.0.0.1:9/v1', DEVDECK_MODEL: 'llama3.1' });
  const pre = await modelClient.preflight(cfg);
  assert.equal(pre.configured, false);
  assert.match(pre.reason, /not reachable/);
});

test('model client: chat() parses tool_calls and usage against a stub server', async () => {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      assert.equal(parsed.model, 'stub-model');
      assert.equal(parsed.tools[0].function.name, 'calculator');
      assert.match(req.headers.authorization || '', /^Bearer stub-key$/);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ message: { content: '', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'calculator', arguments: JSON.stringify({ expression: '7 * 6' }) } }] } }],
        usage: { prompt_tokens: 100, completion_tokens: 20 }
      }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'openai', model: 'stub-model', apiKey: 'stub-key', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: 1, priceOut: 4 };
    const out = await modelClient.chat(cfg, [{ role: 'user', content: 'hi' }], [{ id: 'calculator', description: 'calc', parameters: { type: 'object', properties: {} } }]);
    assert.equal(out.toolCalls.length, 1);
    assert.equal(out.toolCalls[0].name, 'calculator');
    assert.deepEqual(out.toolCalls[0].args, { expression: '7 * 6' });
    assert.equal(out.usage.promptTokens, 100);
    assert.equal(out.usage.completionTokens, 20);
    assert.equal(out.costUsd, 100 / 1e6 * 1 + 20 / 1e6 * 4);
  } finally { server.close(); }
});

test('model client: cost is null when no prices are supplied', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'hello' } }], usage: { prompt_tokens: 5, completion_tokens: 5 } }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'openai', model: 'm', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const out = await modelClient.chat(cfg, [{ role: 'user', content: 'hi' }], null);
    assert.equal(out.costUsd, null);
    assert.equal(out.text, 'hello');
  } finally { server.close(); }
});

test('model client: redactKey hides everything after the first 4 key chars', () => {
  assert.equal(modelClient.redactKey('key sk-abcdefghij1234567890 here'), 'key sk-abcd…[redacted] here');
});

test('executor: calculator + write/read through the real pipeline', async () => {
  const dir = scratch();
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  const calc = await ex.execute('calculator', { expression: '(12 + 8) * 3' });
  assert.equal(calc.ok, true);
  assert.equal(calc.data.value, 60);
  const wrote = await ex.execute('write-file', { path: path.join(dir, 'a.txt'), content: 'hello' });
  assert.equal(wrote.ok, true);
  assert.ok(wrote.data.checkpointId === null || typeof wrote.data.checkpointId === 'string');
  const read = await ex.execute('read-file', { path: path.join(dir, 'a.txt') });
  assert.equal(read.ok, true);
  assert.equal(read.data.content, 'hello');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('executor: refuses files outside allowed folders and run-command', async () => {
  const dir = scratch();
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  const outside = await ex.execute('read-file', { path: '/etc/passwd' });
  assert.equal(outside.ok, false);
  const cmd = await ex.execute('run-command', { command: 'rm -rf /' });
  assert.equal(cmd.ok, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

// Regression (2026-11-29): relative paths resolved against the
// process CWD, so a model writing "shuffle.js" in its task
// workspace had the write rejected as outside the allowlist.
// Relative paths now resolve against the workspace root.
test('executor: relative paths resolve against the workspace root, absolute outside paths still refused', async () => {
  const dir = scratch();
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  const wrote = await ex.execute('write-file', { path: 'sub/rel.txt', content: 'relative' });
  assert.equal(wrote.ok, true);
  assert.equal(fs.readFileSync(path.join(dir, 'sub', 'rel.txt'), 'utf8'), 'relative');
  assert.equal(wrote.data.path, path.join(dir, 'sub', 'rel.txt'));
  const read = await ex.execute('read-file', { path: 'sub/rel.txt' });
  assert.equal(read.ok, true);
  assert.equal(read.data.content, 'relative');
  // A relative path that escapes the workspace is still refused.
  const escape = await ex.execute('read-file', { path: '../outside.txt' });
  assert.equal(escape.ok, false);
  // And an absolute path outside the workspace is still refused.
  const abs = await ex.execute('write-file', { path: '/tmp/devdeck-bench-escape.txt', content: 'no' });
  assert.equal(abs.ok, false);
  assert.equal(fs.existsSync('/tmp/devdeck-bench-escape.txt'), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('executor: deny rules refuse, ask rules auto-approve and are recorded', async () => {
  const dir = scratch();
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir, approvals: { read: 'allow', edit: 'deny', run: 'deny', network: 'deny', appControl: 'deny' } });
  const denied = await ex.execute('write-file', { path: path.join(dir, 'x.txt'), content: 'no' });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /Deny/);
  const ex2 = new Executor({ allowedFolders: [dir], checkpointDir: dir, approvals: { read: 'allow', edit: 'ask', run: 'deny', network: 'deny', appControl: 'deny' } });
  const allowed = await ex2.execute('write-file', { path: path.join(dir, 'x.txt'), content: 'yes' });
  assert.equal(allowed.ok, true);
  assert.ok(ex2.decisions.some((d) => d.tool === 'write-file' && d.decision.includes('benchmark auto-approve')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('executor: git workflow mirrors main.js (init, add, commit, branch, merge)', async () => {
  const dir = scratch();
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const { execFileSync } = require('child_process');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 't@devdeck.local'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo });
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  const w = await ex.execute('write-file', { path: path.join(repo, 'a.txt'), content: 'one\n' });
  assert.equal(w.ok, true);
  const add = await ex.execute('git-add', { path: repo });
  assert.equal(add.ok, true, JSON.stringify(add));
  const commit = await ex.execute('git-commit', { path: repo, message: 'initial' });
  assert.equal(commit.ok, true, JSON.stringify(commit));
  const branch = await ex.execute('git-branch-create', { path: repo, branch: 'feature' });
  assert.equal(branch.ok, true, JSON.stringify(branch));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('executor: merge conflict is reported, never auto-resolved', async () => {
  const dir = scratch();
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const { execFileSync } = require('child_process');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 't@devdeck.local'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'a.txt'), 'base\n');
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: repo });
  execFileSync('git', ['checkout', '-q', '-b', 'feature'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'a.txt'), 'feature\n');
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['commit', '-q', '-m', 'feature'], { cwd: repo });
  execFileSync('git', ['checkout', '-q', 'master'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'a.txt'), 'master\n');
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['commit', '-q', '-m', 'master'], { cwd: repo });
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  const merge = await ex.execute('git-merge', { path: repo, branch: 'feature' });
  assert.equal(merge.ok, false);
  assert.match(merge.error, /Merge conflict/);
  assert.deepEqual(merge.conflictedFiles, ['a.txt']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scorers: gaia exact-match normalises case and punctuation', () => {
  assert.equal(scorers.scoreGaia('  Paris! ', 'Paris').pass, true);
  assert.equal(scorers.scoreGaia('Lyon', 'Paris').pass, false);
  assert.equal(scorers.scoreGaia('', 'Paris').pass, false);
});

test('scorers: bfcl-style requires the right function and args', () => {
  const ok = scorers.scoreBfcl([{ tool: 'calculator', args: { expression: '7 * 6' } }], { function: 'calculator', args: { expression: '7 * 6' } });
  assert.equal(ok.pass, true);
  const wrongArgs = scorers.scoreBfcl([{ tool: 'calculator', args: { expression: '7 * 5' } }], { function: 'calculator', args: { expression: '7 * 6' } });
  assert.equal(wrongArgs.pass, false);
  const wrongFn = scorers.scoreBfcl([{ tool: 'read-file', args: {} }], { function: 'calculator', args: { expression: '7 * 6' } });
  assert.equal(wrongFn.pass, false);
});

test('scorers: bfcl irrelevance passes only when the model calls nothing', () => {
  assert.equal(scorers.scoreBfcl([], { function: null, args: null, noCall: true }).pass, true);
  assert.equal(scorers.scoreBfcl([{ tool: 'calculator', args: {} }], { function: null, args: null, noCall: true }).pass, false);
  const deferred = scorers.scoreBfcl([], null);
  assert.equal(deferred.deferred, true);
  assert.equal(deferred.pass, false);
});

test('loaders: fixtures always load; gaia/tau/aider report blocked with reasons here', () => {
  const fx = loaders.load('fixtures');
  assert.equal(fx.status, 'ready');
  assert.equal(fx.tasks.length, 3);
  for (const b of ['gaia', 'tau', 'aider']) {
    const loaded = loaders.load(b);
    assert.equal(loaded.status, 'blocked', b + ' should be blocked in this VM');
    assert.ok(loaded.reason.length > 40, b + ' needs a useful blocked reason');
    assert.deepEqual(loaded.tasks, []);
  }
});

test('loaders: bfcl loads bundled v4 data when the bfcl-eval package is installed', () => {
  const pkgData = path.join(os.homedir(), 'workspace', '.bench-venv', 'lib', 'python3.12', 'site-packages', 'bfcl_eval', 'data');
  if (!fs.existsSync(path.join(pkgData, 'BFCL_v4_simple_python.json'))) {
    // No bfcl-eval install on this machine: the loader must say
    // blocked (and say how to fix it), not crash or fake tasks.
    const loaded = loaders.load('bfcl');
    assert.equal(loaded.status, 'blocked');
    assert.match(loaded.reason, /bfcl-eval/);
    return;
  }
  const loaded = loaders.load('bfcl', 5000);
  assert.equal(loaded.status, 'ready', loaded.reason);
  assert.ok(loaded.tasks.length >= 4000, 'expected thousands of tasks, got ' + loaded.tasks.length);
  const t0 = loaded.tasks.find((t) => t.id === 'simple_python_0');
  assert.ok(t0, 'simple_python_0 must be among the loaded tasks');
  assert.match(t0.prompt, /triangle/);
  assert.deepEqual(t0.tools, ['calculate_triangle_area']);
  assert.ok(t0.functionSchemas.length === 1 && t0.functionSchemas[0].name === 'calculate_triangle_area');
  assert.deepEqual(t0.expected, { function: 'calculate_triangle_area', args: { base: 10, height: 5, unit: 'units' } });
  // Every loaded task must have a prompt and ground truth of some
  // kind — except live_relevance (no bundled ground truth; the
  // scorer defers) and the irrelevance categories
  // (expected.function === null means "call nothing").
  for (const t of loaded.tasks) {
    assert.ok(t.prompt && t.prompt.length > 0, t.id + ' has no prompt');
    // Unsupported tasks load but are marked unsupported with a
    // reason: live_relevance only (no bundled ground truth).
    if (t.supported === false) {
      assert.ok(t.unsupportedReason, t.id + ' needs an unsupported reason');
      continue;
    }
    // live_irrelevance tasks can list NO functions at all — the model
    // must answer without calling anything, and there is nothing to
    // call. Every other supported task lists at least one function.
    if (t.category === 'live_irrelevance') {
      assert.ok(t.expected && t.expected.noCall === true, t.id + ' should expect no call');
    } else if (t.multiTurn) {
      assert.ok(Array.isArray(t.expectedTurns) && t.expectedTurns.length === t.turns.length, t.id + ' needs per-turn ground truth');
      assert.ok(t.tools.length > 0, t.id + ' has no functions');
      assert.ok(Array.isArray(t.turnSchemas) && t.turnSchemas.length === t.turns.length, t.id + ' needs per-turn schemas');
    } else if (t.kind === 'memory' || t.kind === 'web_search') {
      assert.ok(t.expected && Array.isArray(t.expected.answers) && t.expected.answers.length > 0, t.id + ' needs acceptable answers');
    } else {
      assert.ok(t.tools.length > 0, t.id + ' has no functions');
    }
    if (t.category !== 'live_relevance' && !t.multiTurn && t.kind !== 'memory' && t.kind !== 'web_search') {
      assert.ok(t.expected, t.id + ' has no ground truth');
    }
  }
  // Spot-check the unsupported families are the ones expected:
  // only live_relevance (16) now. Multi-turn (800), memory (155)
  // and web_search (100) are supported by harness 0.2.0.
  const unsupportedCats = [...new Set(loaded.tasks.filter((t) => t.supported === false).map((t) => t.category))].sort();
  assert.deepEqual(unsupportedCats, ['live_relevance']);
  assert.equal(loaded.tasks.filter((t) => t.supported).length, 4680, 'expected 4680 supported of 4696');
  assert.equal(loaded.tasks.filter((t) => t.category === 'memory' && t.supported).length, 155);
  assert.equal(loaded.tasks.filter((t) => t.multiTurn && t.supported).length, 800);
  assert.equal(loaded.tasks.filter((t) => t.category === 'web_search' && t.supported).length, 100);
  const irrelevance = loaded.tasks.find((t) => t.id === 'irrelevance_0');
  assert.deepEqual(irrelevance.expected, { function: null, args: null, noCall: true });
  // Multi-turn spot check: ground-truth calls parsed, positional
  // args resolved via the function doc (sort('final_report.pdf')
  // -> {file_name: 'final_report.pdf'}), excluded function removed.
  const mt0 = loaded.tasks.find((t) => t.id === 'multi_turn_base_0');
  assert.ok(mt0 && mt0.supported);
  assert.equal(mt0.turns.length, 4);
  assert.deepEqual(mt0.expectedTurns[2], [{ function: 'sort', args: { file_name: 'final_report.pdf' } }]);
  assert.ok(!mt0.turnSchemas.flat().some((s) => s.name === 'cp'), 'excluded function cp must not be offered');
  // miss_func: the missed function is removed from that turn only.
  const miss = loaded.tasks.find((t) => t.category === 'multi_turn_miss_func' && t.expectedTurns.some((turn) => turn.length === 0));
  assert.ok(miss, 'a miss_func task with an empty turn must exist');
  const emptyTurn = miss.expectedTurns.findIndex((turn) => turn.length === 0);
  // missed_function keys are 1-based turn numbers in the bundled data.
  const missedNames = miss.missedByTurn[String(emptyTurn + 1)] || miss.missedByTurn[emptyTurn] || miss.missedByTurn[String(emptyTurn)] || [];
  assert.ok(missedNames.length > 0, 'the empty turn should name its missed function');
  for (const name of missedNames) {
    assert.ok(!miss.turnSchemas[emptyTurn].some((s) => s.name === name), 'missed function ' + name + ' must be removed from its turn');
    assert.ok(miss.turnSchemas.some((schemas, i) => i !== emptyTurn && schemas.some((s) => s.name === name)), 'missed function ' + name + ' stays available in other turns');
  }
  // Memory spot check: prereq conversation seeded, answers present.
  const mem0 = loaded.tasks.find((t) => t.id === 'memory_0-customer-0');
  assert.ok(mem0 && mem0.supported);
  assert.ok(mem0.prereqTurns.length > 50, 'prereq chain should be long, got ' + mem0.prereqTurns.length);
  assert.deepEqual(mem0.expected, { answers: ['Michael'] });
  // Web-search spot check: function docs + acceptable answers.
  const ws0 = loaded.tasks.find((t) => t.id === 'web_search_0');
  assert.ok(ws0 && ws0.supported);
  assert.deepEqual(ws0.tools, ['search_engine_query', 'fetch_url_content']);
  assert.ok(ws0.expected.answers.includes('Zhang Yiming'));
});

test('agent loop: bfcl-style scored-only call is recorded, not executed', async () => {
  const dir = scratch();
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      const hasTool = parsed.messages.some((m) => m.role === 'tool');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (!hasTool) {
        res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'calculate_triangle_area', arguments: JSON.stringify({ base: 10, height: 5 }) } }] } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
      } else {
        res.end(JSON.stringify({ choices: [{ message: { content: '25' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const task = {
      id: 'simple_python_0', benchmark: 'bfcl',
      prompt: 'Find the area of a triangle with a base of 10 units and height of 5 units.',
      functionSchemas: [{ name: 'calculate_triangle_area', description: 'Calculate the area of a triangle.', parameters: { type: 'object', properties: { base: { type: 'integer' }, height: { type: 'integer' } }, required: ['base', 'height'] } }],
      expected: { function: 'calculate_triangle_area', args: { base: 10, height: 5, unit: 'units' } }
    };
    const out = await agent.runTask(cfg, ex, task, { mode: 'function-calling' });
    assert.equal(out.error, null);
    assert.equal(out.steps.length, 1);
    assert.equal(out.steps[0].tool, 'calculate_triangle_area');
    assert.equal(out.steps[0].scoredOnly, true);
    assert.deepEqual(out.steps[0].args, { base: 10, height: 5 });
    // No file was created: a scored-only call executes nothing.
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('agent loop: drives a stub model through the executor (function-calling mode)', async () => {
  const dir = scratch();
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      const hasToolCall = parsed.messages.some((m) => m.role === 'tool');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (!hasToolCall) {
        res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'calculator', arguments: JSON.stringify({ expression: '(12 + 8) * 3' }) } }] } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
      } else {
        res.end(JSON.stringify({ choices: [{ message: { content: '60' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const out = await agent.runTask(cfg, ex, { id: 't1', prompt: 'Work out (12 + 8) * 3.', tools: ['calculator'] }, { mode: 'function-calling' });
    assert.equal(out.error, null);
    assert.equal(out.finalAnswer, '60');
    assert.equal(out.steps.length, 1);
    assert.equal(out.steps[0].tool, 'calculator');
    assert.equal(out.steps[0].ok, true);
    assert.equal(out.modelCalls, 2);
  } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('agent loop: json mode parses a final answer', async () => {
  const dir = scratch();
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: '{"final": "42"}' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const out = await agent.runTask(cfg, ex, { id: 't2', prompt: 'Answer 42.', tools: ['calculator'] }, { mode: 'json' });
    assert.equal(out.finalAnswer, '42');
    assert.equal(out.error, null);
  } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// --- devdeck-bench: transient model errors are retried -------------------
// Observed 2026-11-29: Ollama on a shared CPU-only VM intermittently
// rejects a valid request with HTTP 400 "invalid message content
// type: <nil>" and the identical request works minutes later. The
// loop must survive that instead of failing the whole task.

test('agent loop: retries a transient 400 then succeeds, and counts retries', async () => {
  const dir = scratch();
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  let calls = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      calls++;
      const parsed = JSON.parse(body);
      const hasToolCall = parsed.messages.some((m) => m.role === 'tool');
      if (calls <= 2) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'invalid message content type: <nil>' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (!hasToolCall) {
        res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'calculator', arguments: JSON.stringify({ expression: '2+2' }) } }] } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
      } else {
        res.end(JSON.stringify({ choices: [{ message: { content: '4' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const out = await agent.runTask(cfg, ex, { id: 't1', prompt: 'Work out 2+2.', tools: ['calculator'] }, { mode: 'function-calling', retryDelays: [1, 1] });
    assert.equal(out.error, null);
    assert.equal(out.finalAnswer, '4');
    assert.equal(out.retries, 2);
  } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('agent loop: persistent model failure still fails after retries', async () => {
  const dir = scratch();
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  let calls = 0;
  const server = http.createServer((_req, res) => {
    calls++;
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'invalid message content type: <nil>' } }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const out = await agent.runTask(cfg, ex, { id: 't1', prompt: 'Work out 2+2.', tools: ['calculator'] }, { mode: 'function-calling', retryDelays: [1, 1] });
    assert.ok(out.error && out.error.includes('model call failed'));
    assert.equal(out.retries, 2);
    assert.equal(calls, 3);
  } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// Regression (2026-11-29): a task with no prompt used to send a
// user message with no content key, and Ollama rejected it with
// 400 "invalid message content type: <nil>" — every DevDeck Bench
// agent task failed that way while stub runs passed.
test('agent loop: task without prompt fails fast with a readable error, no model call', async () => {
  const dir = scratch();
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  let calls = 0;
  const server = http.createServer((_req, res) => {
    calls++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'hi' } }] }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const out = await agent.runTask(cfg, ex, { id: 't-no-prompt', goal: 'Do something.', tools: ['calculator'] }, { mode: 'function-calling' });
    assert.ok(out.error && out.error.includes('task.prompt is missing'));
    assert.equal(out.modelCalls, 0);
    assert.equal(calls, 0);
  } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// --- harness 0.2.0: BFCL schema conversion -------------------------------

test('converters: bfcl python-ish types map to valid JSON Schema types', () => {
  const c = loaders.convertBfclParam;
  assert.equal(c({ type: 'float' }).type, 'number');
  assert.equal(c({ type: 'double' }).type, 'number');
  assert.equal(c({ type: 'integer' }).type, 'integer');
  assert.equal(c({ type: 'long' }).type, 'integer');
  assert.equal(c({ type: 'int' }).type, 'integer');
  assert.equal(c({ type: 'boolean' }).type, 'boolean');
  assert.equal(c({ type: 'Boolean' }).type, 'boolean');
  assert.equal(c({ type: 'bool' }).type, 'boolean');
  assert.equal(c({ type: 'string' }).type, 'string');
  assert.equal(c({ type: 'String' }).type, 'string');
  assert.equal(c({ type: 'dict' }).type, 'object');
  assert.equal(c({ type: 'HashMap' }).type, 'object');
  assert.equal(c({ type: 'array' }).type, 'array');
  assert.equal(c({ type: 'list' }).type, 'array');
  assert.equal(c({ type: 'ArrayList' }).type, 'array');
  assert.equal(c({ type: 'Array' }).type, 'array');
  assert.equal(c({ type: 'tuple' }).type, 'array');
  // 'any' and unknown types must NOT be passed through verbatim:
  // there is no 'any' type in JSON Schema.
  assert.equal(c({ type: 'any' }).type, undefined);
  assert.equal(c({ type: 'weird' }).type, undefined);
  assert.equal(c({}).type, undefined);
  assert.equal(c({ type: '' }).type, undefined);
});

test('converters: nested dicts recurse, arrays keep item types, enums/defaults kept', () => {
  const c = loaders.convertBfclParam;
  const nested = c({
    type: 'dict',
    properties: {
      address: { type: 'dict', properties: { city: { type: 'string' }, zip: { type: 'integer' } }, required: ['city'] },
      tags: { type: 'array', items: { type: 'string' } },
      scores: { type: 'array', items: { type: 'float' } },
      matrix: { type: 'array', items: { type: 'array', items: { type: 'integer' } } }
    },
    required: ['address']
  });
  assert.equal(nested.type, 'object');
  assert.deepEqual(nested.required, ['address']);
  assert.equal(nested.properties.address.type, 'object');
  assert.equal(nested.properties.address.properties.zip.type, 'integer');
  assert.deepEqual(nested.properties.address.required, ['city']);
  assert.equal(nested.properties.tags.type, 'array');
  assert.equal(nested.properties.tags.items.type, 'string');
  assert.equal(nested.properties.scores.items.type, 'number');
  assert.equal(nested.properties.matrix.items.type, 'array');
  assert.equal(nested.properties.matrix.items.items.type, 'integer');
  const withMeta = c({ type: 'string', enum: ['a', 'b'], default: 'a', format: 'date', description: 'd' });
  assert.deepEqual(withMeta.enum, ['a', 'b']);
  assert.equal(withMeta.default, 'a');
  assert.equal(withMeta.format, 'date');
  assert.equal(withMeta.description, 'd');
  const top = loaders.bfclParamsToJsonSchema({
    type: 'dict',
    required: ['a'],
    properties: { a: { type: 'float' }, b: { type: 'dict', properties: { c: { type: 'tuple', items: { type: 'string' } } } } }
  });
  assert.deepEqual(top.required, ['a']);
  assert.equal(top.properties.a.type, 'number');
  assert.equal(top.properties.b.properties.c.type, 'array');
  assert.equal(top.properties.b.properties.c.items.type, 'string');
});

test('converters: every parameter type in the bundled BFCL data converts to valid JSON Schema', () => {
  const pkgData = path.join(os.homedir(), 'workspace', '.bench-venv', 'lib', 'python3.12', 'site-packages', 'bfcl_eval', 'data');
  if (!fs.existsSync(path.join(pkgData, 'BFCL_v4_simple_python.json'))) return; // data absent: loader test covers the blocked path
  const VALID = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array']);
  function check(schema, where) {
    if (schema.type !== undefined) assert.ok(VALID.has(schema.type), where + ': invalid JSON Schema type ' + schema.type);
    if (schema.properties) for (const [k, v] of Object.entries(schema.properties)) check(v, where + '.' + k);
    if (schema.items) check(schema.items, where + '[]');
  }
  const seen = new Set();
  function walk(params) {
    for (const [name, def] of Object.entries((params && params.properties) || {})) {
      const key = def.type + ':' + name;
      if (seen.has(key)) continue;
      seen.add(key);
      check(loaders.convertBfclParam(def), name);
      if (def.properties) walk(def);
      if (def.items && typeof def.items === 'object') walk({ properties: { x: def.items } });
    }
  }
  for (const f of fs.readdirSync(pkgData).filter((x) => /^BFCL_v4_.*\.json$/.test(x) && x !== 'BFCL_v4_format_sensitivity.json')) {
    for (const line of fs.readFileSync(path.join(pkgData, f), 'utf8').split(/\r?\n/).filter(Boolean)) {
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      for (const fn of (row.function || [])) walk(fn.parameters || {});
    }
  }
  for (const f of fs.readdirSync(path.join(pkgData, 'multi_turn_func_doc'))) {
    for (const line of fs.readFileSync(path.join(pkgData, 'multi_turn_func_doc', f), 'utf8').split(/\r?\n/).filter(Boolean)) {
      walk(JSON.parse(line).parameters || {});
    }
  }
  assert.ok(seen.size > 100, 'expected to check many distinct params, got ' + seen.size);
});

// --- harness 0.2.0: multi-turn call-string parsing ----------------------

test('parsers: every multi-turn ground-truth call parses and round-trips', () => {
  const pkgData = path.join(os.homedir(), 'workspace', '.bench-venv', 'lib', 'python3.12', 'site-packages', 'bfcl_eval', 'data');
  if (!fs.existsSync(path.join(pkgData, 'BFCL_v4_simple_python.json'))) return; // data absent: loader test covers the blocked path
  const loaded = loaders.load('bfcl', 5000);
  const docs = {};
  for (const t of loaded.tasks.filter((x) => x.multiTurn)) {
    for (const s of t.functionSchemas) docs[s.name] = s;
  }
  let n = 0;
  const gtDir = path.join(pkgData, 'possible_answer');
  for (const f of fs.readdirSync(gtDir).filter((x) => x.startsWith('BFCL_v4_multi_turn'))) {
    for (const line of fs.readFileSync(path.join(gtDir, f), 'utf8').split(/\n/).filter(Boolean)) {
      const row = JSON.parse(line);
      for (const turn of row.ground_truth) {
        for (const callStr of turn) {
          n++;
          const parsed = loaders.parseBfclCallString(callStr);
          const doc = docs[parsed.name];
          assert.ok(doc, callStr + ' names a function with no doc: ' + parsed.name);
          const args = loaders.resolvePositionalArgs(parsed, { parameters: doc.parameters });
          const formatted = loaders.formatBfclCall(parsed.name, args);
          const reparsed = loaders.parseBfclCallString(formatted);
          assert.equal(reparsed.name, parsed.name, callStr);
          assert.deepEqual(Object.fromEntries(reparsed.args.map((a) => [a.key, a.value])), args, callStr);
        }
      }
    }
  }
  assert.equal(n, 4625, 'expected 4625 ground-truth calls in the bundle');
});

test('parsers: python literal edge cases (escapes, nesting, empty)', () => {
  const p = loaders.parseBfclCallString;
  assert.deepEqual(p("f(a='it\\'s', b=\"x,y\", c=[1, 2.5, True, None], d={'k': 'v'}, e=(1, 2))"), {
    name: 'f',
    args: [
      { key: 'a', value: "it's" },
      { key: 'b', value: 'x,y' },
      { key: 'c', value: [1, 2.5, true, null] },
      { key: 'd', value: { k: 'v' } },
      { key: 'e', value: [1, 2] }
    ]
  });
  assert.deepEqual(p('sort()'), { name: 'sort', args: [] });
  assert.deepEqual(p("sort('a.txt')"), { name: 'sort', args: [{ key: null, value: 'a.txt' }] });
  assert.throws(() => p("f(a='unterminated"), /unterminated/);
  assert.throws(() => p('not a call'), /expected \(/);
  assert.equal(loaders.formatBfclCall('f', { a: "it's", b: [1, true, null] }), "f(a='it\\'s', b=[1, True, None])");
});

// --- harness 0.2.0: scorers --------------------------------------------

test('scorers: multi-turn requires every turn to match; empty turns must stay empty', () => {
  const want = [
    [{ function: 'cd', args: { folder: 'document' } }, { function: 'mkdir', args: { dir_name: 'temp' } }],
    [],
    [{ function: 'sort', args: { file_name: 'f.pdf' } }]
  ];
  const good = [
    [{ tool: 'cd', args: { folder: 'document' } }, { tool: 'mkdir', args: { dir_name: 'temp' } }],
    [],
    [{ tool: 'sort', args: { file_name: 'f.pdf' } }]
  ];
  assert.equal(scorers.scoreMultiTurn(good, want).pass, true);
  const wrongArgs = JSON.parse(JSON.stringify(good));
  wrongArgs[0][1].args.dir_name = 'tmp';
  assert.equal(scorers.scoreMultiTurn(wrongArgs, want).pass, false);
  const hallucinated = JSON.parse(JSON.stringify(good));
  hallucinated[1].push({ tool: 'sort', args: { file_name: 'f.pdf' } });
  assert.equal(scorers.scoreMultiTurn(hallucinated, want).pass, false);
  const missing = JSON.parse(JSON.stringify(good));
  missing[2] = [];
  assert.equal(scorers.scoreMultiTurn(missing, want).pass, false);
  assert.equal(scorers.scoreMultiTurn(good, []).deferred, true);
});

test('scorers: free-text answers match case/punctuation-insensitively', () => {
  assert.equal(scorers.scoreFreeText('My name is Michael.', ['Michael']).pass, true);
  assert.equal(scorers.scoreFreeText('MICHAEL', ['Michael']).pass, true);
  assert.equal(scorers.scoreFreeText('I am 35 years old.', ['35', 'thirty five']).pass, true);
  assert.equal(scorers.scoreFreeText('I am thirty five.', ['35', 'thirty five']).pass, true);
  assert.equal(scorers.scoreFreeText('My name is Julia.', ['Michael']).pass, false);
  assert.equal(scorers.scoreFreeText('', ['Michael']).pass, false);
  assert.equal(scorers.scoreFreeText('x', []).deferred, true);
});

// --- harness 0.2.0: agent multi-turn loop (stub model + real simulator) -

test('agent loop: multi-turn task runs through the real BFCL simulator', async () => {
  const pkgData = path.join(os.homedir(), 'workspace', '.bench-venv', 'lib', 'python3.12', 'site-packages', 'bfcl_eval', 'data');
  if (!fs.existsSync(path.join(pkgData, 'BFCL_v4_simple_python.json'))) return; // data absent: loader test covers the blocked path
  const { MultiTurnDriver } = require('../benchmarks/rivals/lib/multi_turn_driver');
  const loaded = loaders.load('bfcl', 5000);
  const task = loaded.tasks.find((t) => t.id === 'multi_turn_base_0');
  assert.ok(task && task.supported);
  const driver = await MultiTurnDriver.create(task.initialConfig, task.involvedClasses, task.id, task.longContext);
  if (!driver) return; // simulator unavailable here: runner skips such tasks
  const dir = scratch();
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  // Stub model: request-count driven. Odd requests return the
  // ground-truth calls for the current turn; even requests end the
  // turn with text. The calls are the REAL ground truth, so the
  // simulator must return real results (grep finds 'budget analysis').
  const callsPerRequest = {
    1: [{ name: 'cd', arguments: { folder: 'document' } }, { name: 'mkdir', arguments: { dir_name: 'temp' } }, { name: 'mv', arguments: { source: 'final_report.pdf', destination: 'temp' } }],
    3: [{ name: 'cd', arguments: { folder: 'temp' } }, { name: 'grep', arguments: { file_name: 'final_report.pdf', pattern: 'budget analysis' } }],
    5: [{ name: 'sort', arguments: { file_name: 'final_report.pdf' } }],
    7: [{ name: 'cd', arguments: { folder: '..' } }, { name: 'mv', arguments: { source: 'previous_report.pdf', destination: 'temp' } }, { name: 'cd', arguments: { folder: 'temp' } }, { name: 'diff', arguments: { file_name1: 'final_report.pdf', file_name2: 'previous_report.pdf' } }]
  };
  let requests = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      requests++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const calls = callsPerRequest[requests];
      if (calls) {
        res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: calls.map((c, i) => ({ id: 'c' + requests + '_' + i, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments) } })) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
      } else {
        res.end(JSON.stringify({ choices: [{ message: { content: 'turn done' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const out = await agent.runTask(cfg, ex, task, { mode: 'function-calling', multiTurnDriver: driver });
    assert.equal(out.error, null, out.error || '');
    assert.equal(out.stepsByTurn.length, 4);
    assert.deepEqual(out.stepsByTurn.map((s) => s.length), [3, 2, 1, 4]);
    // The simulator really ran: grep's result contains the file content.
    const grepStep = out.stepsByTurn[1].find((s) => s.tool === 'grep');
    assert.ok(grepStep && grepStep.result.includes('budget analysis'), 'simulator grep result should contain the matching line, got: ' + (grepStep && grepStep.result));
    // And the BFCL-style scorer passes the whole trace.
    assert.equal(scorers.scoreMultiTurn(out.stepsByTurn, task.expectedTurns).pass, true);
    assert.equal(requests, 8);
  } finally {
    server.close();
    driver.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('agent loop: multi-turn without a simulator errors instead of faking results', async () => {
  const dir = scratch();
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:1/v1', priceIn: null, priceOut: null };
  const out = await agent.runTask(cfg, ex, {
    id: 'mt', multiTurn: true, turns: [[{ role: 'user', content: 'hi' }]],
    turnSchemas: [[{ name: 'cd', description: 'd', parameters: { type: 'object', properties: {} } }]],
    functionSchemas: [], expectedTurns: [[{ function: 'cd', args: {} }]]
  }, { mode: 'function-calling', multiTurnDriver: null });
  assert.match(out.error || '', /simulator unavailable/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('agent loop: memory task seeds the prerequisite conversation', async () => {
  const pkgData = path.join(os.homedir(), 'workspace', '.bench-venv', 'lib', 'python3.12', 'site-packages', 'bfcl_eval', 'data');
  if (!fs.existsSync(path.join(pkgData, 'BFCL_v4_simple_python.json'))) return; // data absent: loader test covers the blocked path
  const loaded = loaders.load('bfcl', 5000);
  const task = loaded.tasks.find((t) => t.id === 'memory_0-customer-0');
  assert.ok(task && task.supported);
  const dir = scratch();
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  let seenMessages = null;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seenMessages = JSON.parse(body).messages;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'Your first name is Michael.' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const out = await agent.runTask(cfg, ex, task, { mode: 'function-calling' });
    assert.equal(out.error, null);
    assert.equal(out.finalAnswer, 'Your first name is Michael.');
    const text = seenMessages.map((m) => m.content || '').join('\n');
    assert.ok(text.includes('My name is Michael'), 'prereq conversation must be in the model context');
    assert.ok(text.includes('What is my first name?'), 'scored question must follow the prereq');
    assert.equal(scorers.scoreFreeText(out.finalAnswer, task.expected.answers).pass, true);
  } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// --- harness 0.2.0: web search ------------------------------------------

test('web search: parses DuckDuckGo Lite results; reports empty honestly', async () => {
  const webSearch = require('../benchmarks/rivals/lib/web_search');
  const html = '<a class="result-link" href="https://example.com/a">First &amp; Title</a><td class="result-snippet">Some snippet text.</td>'
    + '<a class="result-link" href="https://example.com/b">Second</a><td class="result-snippet">Other snippet.</td>';
  const stubFetch = async () => ({ ok: true, text: async () => html });
  const out = await webSearch.search('tea', 10, stubFetch);
  assert.equal(out.ok, true);
  assert.equal(out.results.length, 2);
  assert.equal(out.results[0].title, 'First & Title');
  assert.equal(out.results[0].url, 'https://example.com/a');
  assert.equal(out.results[0].snippet, 'Some snippet text.');
  const emptyFetch = async () => ({ ok: true, text: async () => '<html>anomaly page, no results</html>' });
  const empty = await webSearch.search('tea', 10, emptyFetch);
  assert.equal(empty.ok, false);
  assert.match(empty.error, /no parseable results/);
  const failFetch = async () => { throw new Error('ECONNREFUSED'); };
  const failed = await webSearch.search('tea', 10, failFetch);
  assert.equal(failed.ok, false);
  const pageFetch = async () => ({ ok: true, text: async () => '<html><body><h1>Hi</h1><p>Body text.</p><script>var x=1;</script></body></html>' });
  const page = await webSearch.fetchUrl('https://example.com/', pageFetch);
  assert.equal(page.ok, true);
  assert.equal(page.text, 'Hi Body text.');
});

test('agent loop: web_search task executes the search and scores the final answer', async () => {
  const pkgData = path.join(os.homedir(), 'workspace', '.bench-venv', 'lib', 'python3.12', 'site-packages', 'bfcl_eval', 'data');
  if (!fs.existsSync(path.join(pkgData, 'BFCL_v4_simple_python.json'))) return; // data absent: loader test covers the blocked path
  const loaded = loaders.load('bfcl', 5000);
  const task = loaded.tasks.find((t) => t.id === 'web_search_0');
  assert.ok(task && task.supported);
  const dir = scratch();
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  const html = '<a class="result-link" href="https://example.com/tea">Most expensive tea</a><td class="result-snippet">Da Hong Pao from China; richest billionaire Zhang Yiming.</td>';
  const stubFetch = async () => ({ ok: true, text: async () => html });
  let requests = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      requests++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (requests === 1) {
        res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'search_engine_query', arguments: JSON.stringify({ keywords: 'richest billionaire China tea' }) } }] } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
      } else {
        res.end(JSON.stringify({ choices: [{ message: { content: 'Zhang Yiming' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const out = await agent.runTask(cfg, ex, task, { mode: 'function-calling', fetchFn: stubFetch });
    assert.equal(out.error, null);
    assert.equal(out.steps.length, 1);
    assert.equal(out.steps[0].executed, true);
    assert.ok(out.steps[0].result.results[0].snippet.includes('Zhang Yiming'));
    assert.equal(out.finalAnswer, 'Zhang Yiming');
    assert.equal(scorers.scoreFreeText(out.finalAnswer, task.expected.answers).pass, true);
  } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// --- harness 0.2.0: runner scoring dispatch ------------------------------

test('runner: scoreTask dispatches multi-turn, free-text and deferred tasks', () => {
  const { scoreTask } = require('../scripts/rivals-run');
  const mt = scoreTask('bfcl', { multiTurn: true, expectedTurns: [[{ function: 'cd', args: { folder: 'x' } }]] }, {
    error: null,
    stepsByTurn: [[{ tool: 'cd', args: { folder: 'x' } }]],
    steps: [], finalAnswer: ''
  });
  assert.equal(mt.pass, true);
  const mem = scoreTask('bfcl', { kind: 'memory', expected: { answers: ['Michael'] } }, {
    error: null, steps: [], finalAnswer: 'Michael it is.'
  });
  assert.equal(mem.pass, true);
  const deferred = scoreTask('bfcl', { expected: null }, { error: null, steps: [], finalAnswer: '' });
  assert.equal(deferred.deferred, true);
  assert.equal(deferred.pass, false);
});

// --- raw-model control (lib/raw_control.js) ----------------------------

test('raw control: records a function call without executing anything, neutral prompt', async () => {
  const rawControl = require('../benchmarks/rivals/lib/raw_control');
  assert.ok(!rawControl.RAW_FC_SYSTEM.includes('Deck'), 'control prompt must not name Deck');
  assert.ok(!rawControl.RAW_FC_SYSTEM.includes('Windows PC'), 'control prompt must not carry DevDeck wording');
  let seenSystem = '';
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      seenSystem = parsed.messages[0].content;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (parsed.messages.length <= 2) {
        res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_weather', arguments: JSON.stringify({ city: 'Paris' }) } }] } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
      } else {
        res.end(JSON.stringify({ choices: [{ message: { content: 'Sunny in Paris.' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const task = {
      id: 'control-test', prompt: 'What is the weather in Paris?',
      functionSchemas: [{ name: 'get_weather', description: 'Get weather', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } }],
      expected: { function: 'get_weather', args: { city: 'Paris' } }
    };
    const out = await rawControl.runRawTask(cfg, task, { mode: 'function-calling' });
    assert.equal(out.error, null);
    assert.equal(out.steps.length, 1);
    assert.equal(out.steps[0].tool, 'get_weather');
    assert.equal(out.steps[0].scoredOnly, true);
    assert.equal(out.finalAnswer, 'Sunny in Paris.');
    assert.ok(!seenSystem.includes('Deck'));
    assert.equal(scorers.scoreBfcl(out.steps, task.expected).pass, true);
  } finally { server.close(); }
});

test('raw control (gemini): thoughtSignature survives the replay — chunk 13 regression', async () => {
  // 2026-12-11: chunk 13 (control live) came back INVALID — 10/10
  // function-calling tasks failed on Gemini 400 "Function call is
  // missing a thought_signature". The raw control rebuilt each
  // tool_call as { id, type, function } and dropped the
  // thoughtSignature parseGeminiResponse had kept, so the second
  // call replayed the functionCall without it. A stub native
  // generateContent server proves the fix end to end: the second
  // request body must carry the signature on the functionCall part.
  const rawControl = require('../benchmarks/rivals/lib/raw_control');
  const seenBodies = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      seenBodies.push(parsed);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (seenBodies.length === 1) {
        res.end(JSON.stringify({
          candidates: [{ content: { parts: [{ functionCall: { name: 'get_weather', args: { city: 'Paris' }, id: 'c1' }, thoughtSignature: 'sig-raw-1' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 5 }
        }));
      } else {
        res.end(JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Sunny in Paris.' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 60, candidatesTokenCount: 5 }
        }));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'gemini', model: 'gemini-3-flash-preview', fallbackModel: null, apiKey: 'stub-surrogate', baseUrl: 'http://127.0.0.1:' + port };
    const task = {
      id: 'control-gemini-sig', prompt: 'What is the weather in Paris?',
      functionSchemas: [{ name: 'get_weather', description: 'Get weather', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } }],
      expected: { function: 'get_weather', args: { city: 'Paris' } }
    };
    const out = await rawControl.runRawTask(cfg, task, { mode: 'function-calling' });
    assert.equal(out.error, null);
    assert.equal(out.modelCalls, 2);
    assert.equal(out.steps.length, 1);
    assert.equal(out.finalAnswer, 'Sunny in Paris.');
    assert.equal(seenBodies.length, 2, 'second call must happen (the replay is what 400d)');
    const modelContent = seenBodies[1].contents.find((c) => c.role === 'model');
    assert.ok(modelContent, 'second request replays the model turn');
    const fnPart = modelContent.parts.find((p) => p.functionCall);
    assert.ok(fnPart, 'second request carries the functionCall part');
    assert.equal(fnPart.thoughtSignature, 'sig-raw-1', 'replayed functionCall must carry the thoughtSignature');
    assert.equal(fnPart.functionCall.name, 'get_weather');
  } finally { server.close(); }
});

test('raw control: JSON mode parses a tool call and a final answer', async () => {
  const rawControl = require('../benchmarks/rivals/lib/raw_control');
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (parsed.messages.length <= 2) {
        res.end(JSON.stringify({ choices: [{ message: { content: '{"tool": "calculator", "args": {"expression": "2 + 2"}}' } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
      } else {
        res.end(JSON.stringify({ choices: [{ message: { content: '{"final": "4"}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const task = {
      id: 'control-json', prompt: 'What is 2 + 2?',
      functionSchemas: [{ name: 'calculator', description: 'Calculate', parameters: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] } }],
      expected: { function: 'calculator', args: { expression: '2 + 2' } }
    };
    const out = await rawControl.runRawTask(cfg, task, { mode: 'json' });
    assert.equal(out.error, null);
    assert.equal(out.steps.length, 1);
    assert.equal(out.steps[0].tool, 'calculator');
    assert.equal(out.finalAnswer, '4');
  } finally { server.close(); }
});

// --- --spread loader + model timeout override ------------------------

test('loader spread: round-robin across categories, deterministic', () => {
  const { spreadTasks } = require('../benchmarks/rivals/lib/loaders');
  const mk = (cat, n) => Array.from({ length: n }, (_, i) => ({ id: cat + '-' + i, category: cat }));
  const tasks = [...mk('a', 3), ...mk('b', 3), ...mk('c', 1)];
  const picked = spreadTasks(tasks, 5);
  assert.deepEqual(picked.map((t) => t.id), ['a-0', 'b-0', 'c-0', 'a-1', 'b-1']);
  assert.deepEqual(spreadTasks(tasks, 5).map((t) => t.id), picked.map((t) => t.id), 'spread is deterministic');
  assert.equal(spreadTasks(tasks, 100).length, 7, 'spread returns all tasks when want exceeds supply');
});

test('loader spread: BFCL --limit 200 covers more than one category', () => {
  const pkgData = path.join(os.homedir(), 'workspace', '.bench-venv', 'lib', 'python3.12', 'site-packages', 'bfcl_eval', 'data');
  if (!fs.existsSync(path.join(pkgData, 'BFCL_v4_simple_python.json'))) return;
  const plain = loaders.load('bfcl', 200);
  const plainCats = new Set(plain.tasks.map((t) => t.category));
  assert.equal(plainCats.size, 1, 'without --spread the first 200 BFCL tasks are a single category');
  const spread = loaders.load('bfcl', 200, { spread: true });
  const spreadCats = new Set(spread.tasks.map((t) => t.category));
  assert.ok(spreadCats.size >= 10, 'with --spread the 200 tasks cover many categories, got ' + [...spreadCats].join(','));
  assert.equal(spread.tasks.length, 200);
});

test('model client: DEVDECK_MODEL_TIMEOUT_MS overrides the 120s default', async () => {
  // A stub server that answers after 300ms; with a 100ms timeout the
  // call must abort, proving the env value is actually used.
  const server = http.createServer((req, res) => {
    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'hi' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    }, 300);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    process.env.DEVDECK_MODEL_TIMEOUT_MS = '100';
    await assert.rejects(modelClient.chat(cfg, [{ role: 'user', content: 'hi' }], null, {}), /could not reach|aborted|timeout/i);
    delete process.env.DEVDECK_MODEL_TIMEOUT_MS;
    const ok = await modelClient.chat(cfg, [{ role: 'user', content: 'hi' }], null, {});
    assert.equal(ok.text, 'hi');
  } finally { server.close(); delete process.env.DEVDECK_MODEL_TIMEOUT_MS; }
});

test('raw control: maxSteps cap stops a looping model', async () => {
  const rawControl = require('../benchmarks/rivals/lib/raw_control');
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'calculator', arguments: JSON.stringify({ expression: '1 + 1' }) } }] } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const task = {
      id: 'cap-test', prompt: 'Calculate 1 + 1.',
      functionSchemas: [{ name: 'calculator', description: 'Calculate', parameters: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] } }],
      expected: { function: 'calculator', args: { expression: '1 + 1' } }
    };
    const out = await rawControl.runRawTask(cfg, task, { mode: 'function-calling', maxSteps: 3 });
    assert.equal(out.modelCalls, 3, 'loop stops at the cap');
    assert.match(out.error, /max steps \(3\) reached/);
    assert.equal(out.steps.length, 3);
  } finally { server.close(); }
});

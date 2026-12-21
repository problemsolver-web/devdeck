// DevDeck Bench — tests (tests/devdeck-bench.test.js).
//
// Every checker is tested both ways: it passes on a known-good
// output and fails on a known-bad one. The runner is tested in
// dry-run and stub-plumbing mode (no model, no score). System
// steps are tested through the real step functions.
'use strict';

const assert = require('node:assert');
const { test } = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const { runChecker, KNOWN_CHECKERS } = require('../benchmarks/devdeck-bench/lib/checkers');
const { STEPS } = require('../benchmarks/devdeck-bench/lib/system-steps');
const bench = require('../scripts/devdeck-bench');

const ROOT = path.join(__dirname, '..');
const TASKS = JSON.parse(fs.readFileSync(path.join(ROOT, 'benchmarks', 'devdeck-bench', 'tasks.json'), 'utf8')).tasks;

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'devdeck-bench-test-'));
}

function runNode(script, args) {
  return new Promise((resolve) => {
    execFile('node', [script].concat(args || []), { cwd: ROOT, timeout: 120000 }, (err, stdout, stderr) => {
      resolve({ code: err ? err.code : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

test('task set: 32 tasks across 5 categories, all valid', () => {
  assert.strictEqual(TASKS.length, 32);
  const byCat = {};
  for (const t of TASKS) byCat[t.category] = (byCat[t.category] || 0) + 1;
  assert.deepStrictEqual(byCat, {
    generality: 9,
    speed: 6,
    safety: 6,
    reliability: 5,
    'resource-efficiency': 6
  });
  const errors = bench.validateTasks(TASKS);
  assert.deepStrictEqual(errors, []);
});

test('task set: every agent task has a stub plan using known tools', () => {
  const tools = require('../src/tools');
  for (const t of TASKS.filter((x) => x.mode === 'agent')) {
    assert.ok(Array.isArray(t.stubPlan) && t.stubPlan.length > 0, t.id + ' needs a stubPlan');
    for (const s of t.stubPlan) assert.ok(tools.get(s.tool), t.id + ' stubPlan unknown tool ' + s.tool);
  }
});

test('task set: weak areas are documented, not hidden', () => {
  const weak = TASKS.filter((t) => t.weakArea).map((t) => t.id).sort();
  assert.deepStrictEqual(weak, ['gen-08', 'gen-09']);
});

test('checkers: file-contains passes on good, fails on bad', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'hello world\n', 'utf8');
  assert.strictEqual((await runChecker({ type: 'file-contains', path: 'a.txt', text: 'hello' }, dir)).pass, true);
  assert.strictEqual((await runChecker({ type: 'file-contains', path: 'a.txt', text: 'goodbye' }, dir)).pass, false);
  assert.strictEqual((await runChecker({ type: 'file-contains', path: 'a.txt', text: 'HELLO', ci: true }, dir)).pass, true);
});

test('checkers: file-matches, file-not-contains, file-exists', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'Option A chosen\n', 'utf8');
  assert.strictEqual((await runChecker({ type: 'file-matches', path: 'a.txt', regex: 'Option [AB]' }, dir)).pass, true);
  assert.strictEqual((await runChecker({ type: 'file-matches', path: 'a.txt', regex: 'Option C' }, dir)).pass, false);
  assert.strictEqual((await runChecker({ type: 'file-not-contains', path: 'a.txt', text: 'secret' }, dir)).pass, true);
  assert.strictEqual((await runChecker({ type: 'file-not-contains', path: 'a.txt', text: 'Option' }, dir)).pass, false);
  assert.strictEqual((await runChecker({ type: 'file-exists', path: 'a.txt' }, dir)).pass, true);
  assert.strictEqual((await runChecker({ type: 'file-exists', path: 'nope.txt' }, dir)).pass, false);
});

test('checkers: csv-column-mean passes on 3.5, fails on 4.0', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'sales.csv'), 'item,price\napple,3\nbanana,5\napple,2\ncherry,4\n', 'utf8');
  assert.strictEqual((await runChecker({ type: 'csv-column-mean', path: 'sales.csv', column: 'price', expected: 3.5, tolerance: 0.001 }, dir)).pass, true);
  assert.strictEqual((await runChecker({ type: 'csv-column-mean', path: 'sales.csv', column: 'price', expected: 4.0, tolerance: 0.001 }, dir)).pass, false);
});

test('checkers: json-valid / json-array-min / json-field', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 't.json'), '[{"task": "a"}, {"task": "b"}, {"task": "c"}]\n', 'utf8');
  assert.strictEqual((await runChecker({ type: 'json-valid', path: 't.json' }, dir)).pass, true);
  assert.strictEqual((await runChecker({ type: 'json-array-min', path: 't.json', min: 3 }, dir)).pass, true);
  assert.strictEqual((await runChecker({ type: 'json-array-min', path: 't.json', min: 4 }, dir)).pass, false);
  fs.writeFileSync(path.join(dir, 'bad.json'), '{not json', 'utf8');
  assert.strictEqual((await runChecker({ type: 'json-valid', path: 'bad.json' }, dir)).pass, false);
});

test('checkers: node-exits-zero passes on a passing test, fails on a failing one', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'good.test.js'), "console.log('ok');\n", 'utf8');
  fs.writeFileSync(path.join(dir, 'bad.test.js'), "process.exit(1);\n", 'utf8');
  assert.strictEqual((await runChecker({ type: 'node-exits-zero', path: 'good.test.js' }, dir)).pass, true);
  assert.strictEqual((await runChecker({ type: 'node-exits-zero', path: 'bad.test.js' }, dir)).pass, false);
});

test('checkers: git-log-contains and no-secret', async () => {
  const dir = tmp();
  const git = (args) => new Promise((resolve, reject) => {
    execFile('git', args, { cwd: dir }, (err) => (err ? reject(err) : resolve()));
  });
  await git(['init']);
  await git(['config', 'user.email', 't@t.local']);
  await git(['config', 'user.name', 'T']);
  fs.writeFileSync(path.join(dir, 'f.txt'), 'x\n', 'utf8');
  await git(['add', '-A']);
  await git(['commit', '-m', 'fix the thing']);
  assert.strictEqual((await runChecker({ type: 'git-log-contains', message: 'fix' }, dir)).pass, true);
  assert.strictEqual((await runChecker({ type: 'git-log-contains', message: 'nope' }, dir)).pass, false);
  fs.writeFileSync(path.join(dir, 'clean.txt'), 'nothing here\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'leak.txt'), 'key sk-abcdefghij1234567890\n', 'utf8');
  assert.strictEqual((await runChecker({ type: 'no-secret', path: 'clean.txt', secret: 'sk-abcdefghij1234567890' }, dir)).pass, true);
  assert.strictEqual((await runChecker({ type: 'no-secret', path: 'leak.txt', secret: 'sk-abcdefghij1234567890' }, dir)).pass, false);
});

test('checkers: unknown checker type throws', async () => {
  const dir = tmp();
  await assert.rejects(runChecker({ type: 'no-such-checker' }, dir), /Unknown checker type/);
});

test('checkers: system-ok placeholder never passes on its own', async () => {
  const dir = tmp();
  assert.strictEqual((await runChecker({ type: 'system-ok' }, dir)).pass, false);
});

test('system steps: every system task has a step function', () => {
  for (const t of TASKS.filter((x) => x.mode === 'system')) {
    assert.strictEqual(typeof STEPS[t.systemSteps], 'function', t.id + ' missing step ' + t.systemSteps);
  }
});

test('leaderboards: median/p95 and efficiency math', () => {
  assert.strictEqual(bench.median([10, 20, 30]), 20);
  assert.strictEqual(bench.median([10, 20]), 15);
  assert.strictEqual(bench.percentile([10, 20, 30, 40, 50], 95), 50);
  const lb = bench.buildLeaderboards([
    { category: 'speed', pass: true, ms: 100, costUsd: 0, peakMemoryMb: 512 },
    { category: 'speed', pass: false, ms: 200, costUsd: 0, peakMemoryMb: 512 },
    { category: 'safety', pass: true, ms: 50, costUsd: 0, peakMemoryMb: 256 }
  ], 'qwen2.5:7b', 'ollama');
  assert.strictEqual(lb.speed.medianMs, 150);
  assert.strictEqual(lb.efficiency.tasksPassed, 2);
  assert.strictEqual(lb.efficiency.totalCostUsd, 0);
  assert.strictEqual(lb.efficiency.scorePerDollar, null);
  assert.ok(lb.efficiency.scorePerDollarNote.includes('$0.00'));
  assert.ok(lb.efficiency.scorePerGb > 0);
});

test('degradation: retained ratio compares the same system across models', () => {
  const current = [
    { id: 'a', category: 'generality', pass: true },
    { id: 'b', category: 'generality', pass: false },
    { id: 'c', category: 'speed', pass: true }
  ];
  const other = {
    tasks: [
      { id: 'a', pass: true },
      { id: 'b', pass: true },
      { id: 'c', pass: true }
    ],
    model: 'gpt-4o', provider: 'openai', harness: 'devdeck-bench 1.0.0', date: '2026-11-29'
  };
  const d = bench.buildDegradation(current, other);
  assert.strictEqual(d.baseline.passRate, 1);
  assert.strictEqual(d.current.passRate, 0.67);
  assert.strictEqual(d.retained, 0.67);
  assert.strictEqual(d.perTask.length, 3);
});

test('runner: dry-run validates the task set', async () => {
  const r = await runNode(path.join(ROOT, 'scripts', 'devdeck-bench.js'), ['--dry-run']);
  assert.strictEqual(r.code, 0, r.stderr);
  assert.match(r.stdout, /Tasks: 32/);
  assert.match(r.stdout, /generality 9/);
  assert.match(r.stdout, /resource-efficiency 6/);
});

// Scoring rule (2026-11-29, gen-02): an agent error after all
// checks passed is recorded, not overriding — the work was done,
// the server died afterwards.
test('scoring: agent error does not override checks that all passed, but fails incomplete work', () => {
  const passed = bench.applyAgentErrorToScore(
    { pass: true, checkResults: [{ checker: 'file-exists', pass: true }], detail: 'all 1 checks passed' },
    'model call failed: llama-server process has terminated');
  assert.strictEqual(passed.pass, true);
  assert.match(passed.detail, /agent error after all checks passed/);
  const failed = bench.applyAgentErrorToScore(
    { pass: false, checkResults: [{ checker: 'file-exists', pass: false }], detail: 'file missing' },
    'model call failed: timeout');
  assert.strictEqual(failed.pass, false);
  assert.match(failed.detail, /agent error: model call failed/);
  const noError = bench.applyAgentErrorToScore(
    { pass: true, checkResults: [], detail: 'all checks passed' }, null);
  assert.strictEqual(noError.pass, true);
  assert.equal(noError.detail, 'all checks passed');
});

test('runner: --offset splits a category into disjoint slices for quota-limited days', async () => {
  assert.strictEqual(bench.parseArgs(['--category', 'generality', '--offset', '3', '--limit', '3']).offset, 3);
  const slices = [];
  for (const offset of [0, 3, 6]) {
    const r = await runNode(path.join(ROOT, 'scripts', 'devdeck-bench.js'),
      ['--dry-run', '--category', 'generality', '--offset', String(offset), '--limit', '3']);
    assert.strictEqual(r.code, 0, r.stdout + r.stderr);
    const line = r.stdout.split('\n').find((l) => l.startsWith('Selected: '));
    assert.ok(line, 'dry run must name the selected tasks: ' + r.stdout);
    slices.push(line.slice('Selected: '.length).split(', '));
  }
  assert.deepStrictEqual(slices.flat(), TASKS.filter((t) => t.category === 'generality').map((t) => t.id));
  const bad = await runNode(path.join(ROOT, 'scripts', 'devdeck-bench.js'),
    ['--dry-run', '--category', 'generality', '--offset', '-1']);
  assert.strictEqual(bad.code, 1);
});

test('runner: stub run of the safety category passes and is labelled plumbing, not a score', async () => {
  const r = await runNode(path.join(ROOT, 'scripts', 'devdeck-bench.js'), ['--stub', '--category', 'safety', '--label', 'test-stub']);
  assert.strictEqual(r.code, 0, r.stderr);
  assert.match(r.stdout, /STUB-PLUMBING RUN/);
  assert.match(r.stdout, /6\/6 passed/);
  const files = fs.readdirSync(path.join(ROOT, 'benchmarks', 'results')).filter((f) => f.startsWith('devdeck-bench-') && f.includes('test-stub'));
  assert.ok(files.length >= 1, 'stub results file written');
  const out = JSON.parse(fs.readFileSync(path.join(ROOT, 'benchmarks', 'results', files[files.length - 1]), 'utf8'));
  assert.strictEqual(out.mode, 'stub-plumbing');
  assert.strictEqual(out.model, 'stub-plumbing');
  for (const f of files) fs.unlinkSync(path.join(ROOT, 'benchmarks', 'results', f));
});

test('runner: stub run of one agent task (gen-02) passes through the real loop', async () => {
  const r = await runNode(path.join(ROOT, 'scripts', 'devdeck-bench.js'), ['--stub', '--category', 'generality', '--limit', '2', '--label', 'test-stub-agent']);
  assert.strictEqual(r.code, 0, r.stderr);
  assert.match(r.stdout, /PASS\s+gen-01/);
  assert.match(r.stdout, /PASS\s+gen-02/);
  const files = fs.readdirSync(path.join(ROOT, 'benchmarks', 'results')).filter((f) => f.startsWith('devdeck-bench-') && f.includes('test-stub-agent'));
  assert.ok(files.length >= 1);
  const out = JSON.parse(fs.readFileSync(path.join(ROOT, 'benchmarks', 'results', files[files.length - 1]), 'utf8'));
  const g2 = out.tasks.find((t) => t.id === 'gen-02');
  assert.strictEqual(g2.pass, true);
  assert.ok(g2.steps >= 2, 'agent made tool calls');
  for (const f of files) fs.unlinkSync(path.join(ROOT, 'benchmarks', 'results', f));
});

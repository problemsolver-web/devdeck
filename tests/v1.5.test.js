// Tests for DevDeck 1.5.0 — developer-features pack, Wave 1
// (picks 1, 2, 3, 5, 6, 7, 10, 12 from docs/DEV-FEATURES-PACK.md).
//
// All offline: stub HTTP servers, fixture repos in os.tmpdir(),
// a fake linter binary, real git/node CLIs on fixture repos. No
// key, no network, no benchmark data.
//
// Each group names the pick it proves, with the unit test first
// and a fixture-repo end-to-end scenario second, as the design doc
// requires. The breaker regression test (rule c) proves the 1.5.0
// exemption: repeatable tools re-execute with identical args and
// never trip; pure tools still trip on the 3rd identical call.
'use strict';

const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { execFile } = require('node:child_process');

const tools = require('../src/tools');
const policy = require('../src/pc-policy');
const agentLoop = require('../src/agent-loop');
const dataTools = require('../src/data-tools');
const prReview = require('../src/pr-review');
const workflows = require('../src/dev-workflows');
const apiRequest = require('../src/api-request');
const checkpoints = require('../src/checkpoints');
const github = require('../src/github');

function scratch() { return fs.mkdtempSync(path.join(os.tmpdir(), 'devdeck-15-test-')); }

async function listen(server) {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return server.address().port;
}

function runCmd(cmd, args, opts) {
  return new Promise((resolve) => {
    execFile(cmd, args, opts || {}, (err, stdout, stderr) => {
      resolve({ code: err ? err.code : 0, stdout: String(stdout || ''), stderr: String(stderr || ''), error: err });
    });
  });
}

const FIXTURE_DIFF = [
  'diff --git a/src/math.js b/src/math.js',
  'index 1111111..2222222 100644',
  '--- a/src/math.js',
  '+++ b/src/math.js',
  '@@ -1,4 +1,6 @@',
  ' function add(a, b) {',
  '-  return a - b;',
  '+  return a + b;',
  ' }',
  '+function mul(a, b) {',
  '+  return a * b;',
  '+}',
  'diff --git a/src/util.js b/src/util.js',
  'index 3333333..4444444 100644',
  '--- a/src/util.js',
  '+++ b/src/util.js',
  '@@ -10,3 +10,4 @@ function greet(name) {',
  '   return "hi " + name;',
  ' }',
  '+// TODO: localise this greeting',
  ''
].join('\n');

// --- Registry + policy (all six new tools) ----------------------------

test('1.5 registry: six new tools exist with the right risk and approval flags; 86 tools total', () => {
  assert.equal(tools.list().length, 86);
  const expect = {
    'review-pr': { risk: 'medium', requiresApproval: false, category: 'integrations' },
    'read-log': { risk: 'low', requiresApproval: false, category: 'files' },
    'lint-run': { risk: 'medium', requiresApproval: true, category: 'system' },
    'api-request': { risk: 'high', requiresApproval: true, category: 'web' },
    'search-code': { risk: 'low', requiresApproval: false, category: 'files' },
    'preview-changes': { risk: 'medium', requiresApproval: false, category: 'files' }
  };
  for (const id of Object.keys(expect)) {
    const t = tools.get(id);
    assert.ok(t, id + ' must be registered');
    assert.equal(t.risk, expect[id].risk, id + ' risk');
    assert.equal(t.requiresApproval, expect[id].requiresApproval, id + ' approval flag');
    assert.equal(t.category, expect[id].category, id + ' category');
    assert.equal(t.execution, 'bridge', id + ' runs through the bridge');
  }
  assert.equal(tools.get('api-request').enabledByDefault, false, 'api-request is off by default, like web-fetch');
  // Validation: missing required args are refused before anything runs.
  assert.equal(tools.validateArgs(tools.get('api-request'), { method: 'GET' }).ok, false);
  assert.equal(tools.validateArgs(tools.get('api-request'), { method: 'GET', url: 'https://example.com/x' }).ok, true);
  assert.equal(tools.validateArgs(tools.get('preview-changes'), { path: '/tmp' }).ok, false);
  assert.equal(tools.validateArgs(tools.get('review-pr'), { owner: 'o', repo: 'r', number: 1 }).ok, true);
});

test('1.5 policy: the six new actions map to the right approval categories', () => {
  assert.equal(policy.categoryForAction('review-pr'), 'network');
  assert.equal(policy.categoryForAction('api-request'), 'network');
  assert.equal(policy.categoryForAction('read-log'), 'read');
  assert.equal(policy.categoryForAction('search-code'), 'read');
  assert.equal(policy.categoryForAction('preview-changes'), 'read');
  assert.equal(policy.categoryForAction('lint-run'), 'run');
});

// --- Pick 1: PR code review -------------------------------------------

test('1.5 review-pr: parseDiff assembles files, hunks and added line numbers', () => {
  const parsed = prReview.parseDiff(FIXTURE_DIFF);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.stats, { files: 2, added: 5, removed: 1 });
  assert.equal(parsed.files[0].path, 'src/math.js');
  assert.deepEqual(parsed.files[0].addedLines, [2, 4, 5, 6]);
  assert.equal(parsed.files[0].hunks[0].newStart, 1);
  assert.equal(parsed.files[1].path, 'src/util.js');
  assert.deepEqual(parsed.files[1].addedLines, [12]);
  assert.equal(prReview.parseDiff('').files.length, 0, 'empty diff parses to no files');
  assert.equal(prReview.parseDiff('x'.repeat(200001)).ok, false, 'diff over 200 KB is refused');
});

test('1.5 review-pr: validateFindings groups by severity and rejects findings that cite lines the PR did not add', () => {
  const parsed = prReview.parseDiff(FIXTURE_DIFF);
  const out = prReview.validateFindings([
    { severity: 'blocking', file: 'src/math.js', line: 2, message: 'add() still subtracts on the old line' },
    { severity: 'nit', file: 'src/util.js', line: 12, message: 'TODO comment left in' },
    { severity: 'should-fix', file: 'src/math.js', line: 1, message: 'context line, not added' },
    { severity: 'critical', file: 'src/math.js', line: 2, message: 'not a real severity' },
    { severity: 'blocking', file: 'src/other.js', line: 2, message: 'file not in the diff' },
    { severity: 'blocking', file: 'src/math.js', line: 4, message: '' }
  ], parsed);
  assert.equal(out.valid.length, 2);
  assert.equal(out.grouped.blocking.length, 1);
  assert.equal(out.grouped.nit.length, 1);
  assert.equal(out.invalid.length, 4);
  assert.match(out.invalid[0].reason, /not a line this PR added/);
  assert.match(out.invalid[1].reason, /severity must be/);
  assert.match(out.invalid[2].reason, /not in this PR diff/);
  assert.match(out.invalid[3].reason, /no message/);
});

test('1.5 review-pr: assembleReview fetches the diff through the GitHub client and posts nothing', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, accept: req.headers.accept, body });
      res.end(FIXTURE_DIFF);
    });
  });
  const port = await listen(server);
  try {
    const client = github.createClient({ token: 'test-token', baseUrl: 'http://127.0.0.1:' + port });
    const review = await prReview.assembleReview(client, 'problemsolver-web', 'devdeck', 42);
    assert.equal(review.owner, 'problemsolver-web');
    assert.equal(review.number, 42);
    assert.equal(review.stats.files, 2);
    assert.equal(review.files[0].path, 'src/math.js');
    assert.ok(seen.every((s) => s.method === 'GET'), 'review must only GET — posting is a separate approval-gated step');
    assert.ok(seen[0].accept.includes('application/vnd.github.diff'), 'diff media type requested');
    assert.equal(seen.length, 1, 'exactly one request: the diff fetch');
  } finally { server.close(); }
});

// --- Pick 2: test generation + run-until-green ------------------------

test('1.5 generate-tests: detectTestStyle reads the test script and the test dir', () => {
  const nodePkg = JSON.stringify({ scripts: { test: 'node --test' } });
  assert.deepEqual(workflows.detectTestStyle(nodePkg, ['package.json', 'tests/math.test.js']).framework, 'node:test');
  assert.equal(workflows.detectTestStyle(JSON.stringify({ scripts: { test: 'jest --coverage' } }), []).framework, 'jest');
  assert.equal(workflows.detectTestStyle(JSON.stringify({ scripts: { test: 'vitest run' } }), []).framework, 'vitest');
  assert.equal(workflows.detectTestStyle(JSON.stringify({ scripts: { test: './run-tests.sh' } }), []).framework, 'custom');
  assert.equal(workflows.detectTestStyle('', ['test_add.py', 'src/add.py']).framework, 'pytest');
  assert.equal(workflows.detectTestStyle('', ['src/add.py']).framework, 'none');
  assert.equal(workflows.detectTestStyle(nodePkg, ['tests/math.test.js']).testDir, 'tests');
});

test('1.5 generate-tests: assertionsWeakened trips when assertions are deleted, not when tests are added', () => {
  const before = "test('add', () => { assert.equal(add(2,3), 5); assert.equal(add(0,0), 0); });";
  const weakened = "test('add', () => { assert.equal(add(2,3), 5); });";
  const strengthened = before + "\ntest('mul', () => { assert.equal(mul(2,3), 6); });";
  assert.equal(workflows.assertionsWeakened(before, weakened).weakened, true);
  assert.deepEqual([workflows.assertionsWeakened(before, weakened).before, workflows.assertionsWeakened(before, weakened).after], [2, 1]);
  assert.equal(workflows.assertionsWeakened(before, strengthened).weakened, false);
  assert.equal(workflows.assertionsWeakened(before, before).weakened, false);
});

test('1.5 generate-tests e2e: generated tests go green on good code and red on a deliberately broken implementation', async () => {
  const dir = scratch();
  try {
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fixture', scripts: { test: 'node --test' } }));
    fs.writeFileSync(path.join(dir, 'src', 'math.js'), 'function add(a, b) { return a + b; }\nmodule.exports = { add };\n');
    // The "generated" test file, in the project's node:test style.
    fs.writeFileSync(path.join(dir, 'tests', 'math.test.js'),
      "const assert = require('node:assert');\nconst test = require('node:test');\nconst { add } = require('../src/math');\n\ntest('add sums two numbers', () => { assert.equal(add(2, 3), 5); assert.equal(add(0, 0), 0); });\n");
    const style = workflows.detectTestStyle(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'), ['tests/math.test.js']);
    assert.equal(style.framework, 'node:test');
    assert.equal(style.testDir, 'tests');
    // Run the generated test file directly: node --test refuses to
    // run recursively from inside a test file (it exits 0 having
    // run nothing), so the direct run is the honest check here.
    const green = await runCmd('node', [path.join(dir, 'tests', 'math.test.js')]);
    assert.equal(green.code, 0, 'generated tests must pass on the good implementation: ' + green.stdout + green.stderr);
    // Break the implementation: the tests must catch it (red).
    fs.writeFileSync(path.join(dir, 'src', 'math.js'), 'function add(a, b) { return a - b; }\nmodule.exports = { add };\n');
    const red = await runCmd('node', [path.join(dir, 'tests', 'math.test.js')]);
    assert.notEqual(red.code, 0, 'the same tests must fail on the broken implementation');
    assert.match(red.stdout + red.stderr, /AssertionError/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// --- Pick 3: error diagnosis + fix loop -------------------------------

test('1.5 fix-error: applySimplePatch ignores the trailing newline of a patch (regression)', () => {
  // A patch ending in a newline used to gain a phantom context
  // line that only matched when the hunk ended at end-of-file.
  const original = 'function add(a, b) {\n  return a - b;\n}\nmodule.exports = { add };\n';
  const patch = '@@ -1,2 +1,2 @@\n function add(a, b) {\n-  return a - b;\n+  return a + b;\n }\n';
  const r = dataTools.applySimplePatch(original, patch);
  assert.equal(r.ok, true, r.error || 'patch applies');
  assert.match(r.content, /return a \+ b;/);
  assert.match(r.content, /module\.exports = \{ add \};/);
});

test('1.5 fix-error: tailLines returns the last N lines with numbers; extractFileRefs finds stack-trace references', () => {
  const text = Array.from({ length: 250 }, (_, i) => 'line ' + (i + 1)).join('\n');
  const tail = dataTools.tailLines(text, 10);
  assert.equal(tail.totalLines, 250);
  assert.equal(tail.returned, 10);
  assert.equal(tail.lines[0].line, 241);
  assert.equal(tail.lines[9].text, 'line 250');
  assert.equal(dataTools.tailLines(text, 0).returned, 100, 'lines=0 falls back to the 100 default');
  const trace = 'Error: boom\n    at add (/home/u/repo/src/add.js:2:10)\n    at Object.<anonymous> (/home/u/repo/tests/add.test.js:7:12)\n    at add (/home/u/repo/src/add.js:2:10)';
  const refs = dataTools.extractFileRefs(trace);
  assert.equal(refs.length, 2, 'duplicate reference deduped');
  assert.deepEqual(refs[0], { file: '/home/u/repo/src/add.js', line: 2, column: 10 });
  assert.deepEqual(refs[1], { file: '/home/u/repo/tests/add.test.js', line: 7, column: 12 });
  assert.deepEqual(dataTools.extractFileRefs('no trace here'), []);
  // Windows stack traces: drive-letter colon + 8.3 short names.
  const winRefs = dataTools.extractFileRefs('    at add (C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\x\\src\\add.js:1:24)');
  assert.deepEqual(winRefs[0], { file: 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\x\\src\\add.js', line: 1, column: 24 });
});

test('1.5 fix-error e2e: log tail -> file:line refs -> patch -> tests green -> checkpoint restores the original', async () => {
  const dir = scratch();
  const userData = scratch();
  try {
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fixture', scripts: { test: 'node --test' } }));
    const buggy = 'function add(a, b) {\n  return a - b;\n}\nmodule.exports = { add };\n';
    fs.writeFileSync(path.join(dir, 'src', 'add.js'), buggy);
    fs.writeFileSync(path.join(dir, 'tests', 'add.test.js'),
      "const assert = require('node:assert');\nconst test = require('node:test');\nconst { add } = require('../src/add');\n\ntest('add', () => { assert.equal(add(2, 3), 5); });\n");
    fs.writeFileSync(path.join(dir, 'app.log'),
      '2026-11-29 10:00:01 starting tests\n2026-11-29 10:00:02 Error: Expected 5, got -1\n    at add (' + path.join(dir, 'src', 'add.js') + ':1:24)\n    at Object.<anonymous> (' + path.join(dir, 'tests', 'add.test.js') + ':4:32)\n');
    // Step 1: read-log (pure helpers): tail + refs.
    const log = fs.readFileSync(path.join(dir, 'app.log'), 'utf8');
    const tail = dataTools.tailLines(log, 100);
    const refs = dataTools.extractFileRefs(tail.lines.map((l) => l.text).join('\n'));
    assert.equal(refs[0].file, path.join(dir, 'src', 'add.js'));
    assert.equal(refs[0].line, 1);
    // Step 2: checkpoint, then patch the file the trace points at.
    const cpId = checkpoints.snapshot(userData, path.join(dir, 'src', 'add.js'), 'fix-error');
    assert.ok(cpId, 'a checkpoint id is returned');
    const patch = '@@ -1,2 +1,2 @@\n function add(a, b) {\n-  return a - b;\n+  return a + b;\n }\n';
    const applied = dataTools.applySimplePatch(buggy, patch);
    assert.equal(applied.ok, true, applied.error || 'patch applies');
    fs.writeFileSync(path.join(dir, 'src', 'add.js'), applied.content);
    // Step 3: verify — the project's own tests go green. (The test
    // file is run directly: node --test refuses to run recursively
    // from inside a test file, so the direct run is the honest
    // check here.)
    const green = await runCmd('node', [path.join(dir, 'tests', 'add.test.js')]);
    assert.equal(green.code, 0, 'tests green after the fix: ' + green.stdout + green.stderr);
    // Step 4: undo — restore the checkpoint, the bug is back.
    const cp = checkpoints.read(userData, cpId);
    assert.ok(cp && cp.contentBase64, 'checkpoint holds the original content');
    fs.writeFileSync(path.join(dir, 'src', 'add.js'), Buffer.from(cp.contentBase64, 'base64').toString('utf8'));
    assert.equal(fs.readFileSync(path.join(dir, 'src', 'add.js'), 'utf8'), buggy);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(userData, { recursive: true, force: true }); }
});

// --- Pick 5: lint / format --------------------------------------------

test('1.5 lint-run: detectLinter picks the configured linter; lintCommand gives the exact allowlisted command', () => {
  assert.deepEqual(workflows.detectLinter(['.eslintrc.json', 'package.json'], '').linter, 'eslint');
  assert.equal(workflows.detectLinter(['eslint.config.js'], '').config, 'eslint.config.js');
  assert.equal(workflows.detectLinter(['ruff.toml'], '').linter, 'ruff');
  assert.equal(workflows.detectLinter(['pyproject.toml'], '[tool.ruff]\nline-length = 88').linter, 'ruff');
  assert.equal(workflows.detectLinter(['pyproject.toml'], '[tool.black]\n').linter, 'black');
  assert.equal(workflows.detectLinter(['.flake8'], '').linter, 'flake8');
  assert.equal(workflows.detectLinter(['.prettierrc'], '').linter, 'prettier');
  assert.equal(workflows.detectLinter(['go.mod'], '').linter, 'gofmt');
  assert.equal(workflows.detectLinter(['main.go'], '').linter, 'gofmt');
  assert.equal(workflows.detectLinter(['package.json', 'README.md'], ''), null, 'no config, no linter — never invented');
  assert.deepEqual(workflows.lintCommand('eslint', 'lint', '.'), { binary: 'eslint', args: ['.'] });
  assert.deepEqual(workflows.lintCommand('eslint', 'format', '.'), { binary: 'eslint', args: ['--fix', '.'] });
  assert.deepEqual(workflows.lintCommand('prettier', 'lint', '.'), { binary: 'prettier', args: ['--check', '.'] });
  assert.deepEqual(workflows.lintCommand('ruff', 'format', '.'), { binary: 'ruff', args: ['check', '--fix', '.'] });
  assert.deepEqual(workflows.lintCommand('black', 'lint', '.'), { binary: 'black', args: ['--check', '.'] });
  assert.deepEqual(workflows.lintCommand('gofmt', 'format', '.'), { binary: 'gofmt', args: ['-w', '.'] });
  assert.match(workflows.lintCommand('flake8', 'format', '.').error, /linter only/);
  assert.match(workflows.lintCommand('made-up', 'lint', '.').error, /Unknown linter/);
  assert.match(workflows.lintCommand('eslint', 'scrub', '.').error, /must be "lint" or "format"/);
});

test('1.5 lint-run e2e: the allowlisted command runs and a non-zero exit is a result, not a crash; a missing binary is an honest error', async () => {
  const dir = scratch();
  const bin = scratch();
  try {
    fs.writeFileSync(path.join(dir, '.eslintrc.json'), JSON.stringify({}));
    // Fake linter: a shell script on POSIX; on Windows a Node script
    // run with the current Node binary (a #!/bin/sh fixture cannot
    // execute there — found by the first Windows release run).
    const isWin = process.platform === 'win32';
    let fakeCmd; let fakeArgs;
    if (isWin) {
      const script = path.join(bin, 'eslint.js');
      fs.writeFileSync(script, 'console.log("src/a.js: fake violation at line 1"); process.exit(1);\n');
      fakeCmd = process.execPath; fakeArgs = [script];
    } else {
      fs.writeFileSync(path.join(bin, 'eslint'), '#!/bin/sh\necho "src/a.js: fake violation at line 1"\nexit 1\n');
      fs.chmodSync(path.join(bin, 'eslint'), 0o755);
      fakeCmd = path.join(bin, 'eslint'); fakeArgs = [];
    }
    const detected = workflows.detectLinter(fs.readdirSync(dir), '');
    assert.equal(detected.linter, 'eslint');
    const cmd = workflows.lintCommand(detected.linter, 'lint', '.');
    const r = await runCmd(fakeCmd, fakeArgs.concat(cmd.args), { cwd: dir });
    assert.equal(r.code, 1, 'a linter that finds violations exits non-zero — that is the result');
    assert.match(r.stdout, /fake violation/);
    // No linter binary on PATH: the honest error path (ENOENT).
    const missing = await runCmd('eslint', ['.'], { cwd: dir, env: { ...process.env, PATH: '/nonexistent-bin-dir' } });
    assert.equal(missing.error && missing.error.code, 'ENOENT');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(bin, { recursive: true, force: true }); }
});

// --- Pick 6: commit-message generation --------------------------------

test('1.5 draft-commit: scope/type suggestions and conventional-commit formatting', () => {
  assert.equal(workflows.suggestCommitScope(['src/agent-loop.js', 'src/tools.js']), 'src');
  assert.equal(workflows.suggestCommitScope(['docs/BENCHMARKS.md']), 'docs');
  assert.equal(workflows.suggestCommitScope(['README.md', 'package.json']), '');
  assert.deepEqual(workflows.suggestCommitType(['tests/a.test.js']), { type: 'test', reason: 'every changed file is a test' });
  assert.deepEqual(workflows.suggestCommitType(['docs/TOOLS.md', 'README.md']), { type: 'docs', reason: 'every changed file is documentation' });
  assert.equal(workflows.suggestCommitType(['src/agent-loop.js']).type, 'feat');
  assert.match(workflows.suggestCommitType(['src/agent-loop.js']).reason, /default/);
  const ok = workflows.formatCommitMessage({ type: 'feat', scope: 'agent-loop', summary: 'Add repeat-call exemption for test runs' });
  assert.equal(ok.ok, true);
  assert.equal(ok.subject, 'feat(agent-loop): add repeat-call exemption for test runs');
  assert.equal(workflows.formatCommitMessage({ type: 'feat', summary: 'Fix the thing.' }).subject, 'feat: fix the thing', 'trailing period stripped, first word lowercased');
  assert.equal(workflows.formatCommitMessage({ type: 'feat', summary: 'x'.repeat(95) }).ok, false, 'subject over 100 chars is refused, not truncated');
  assert.equal(workflows.formatCommitMessage({ type: 'release', summary: 'v1.5.0' }).ok, false);
  assert.equal(workflows.formatCommitMessage({ type: 'feat', scope: 'Bad Scope', summary: 'x' }).ok, false);
  assert.equal(workflows.formatCommitMessage({ type: 'feat', summary: '' }).ok, false);
});

test('1.5 draft-commit e2e: draft from a real staged change, commit with the exact approved message, git log shows it', async () => {
  const dir = scratch();
  try {
    const git = (args) => runCmd('git', ['-c', 'user.email=t@t', '-c', 'user.name=T'].concat(args), { cwd: dir });
    assert.equal((await git(['init', '-q'])).code, 0);
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'hello\n');
    assert.equal((await git(['add', '.'])).code, 0);
    assert.equal((await git(['commit', '-qm', 'feat: initial'])).code, 0);
    fs.appendFileSync(path.join(dir, 'notes.txt'), 'world\n');
    assert.equal((await git(['add', '.'])).code, 0);
    const status = await git(['status', '--porcelain']);
    assert.match(status.stdout, /notes\.txt/);
    const drafted = workflows.formatCommitMessage({
      type: workflows.suggestCommitType(['notes.txt']).type,
      scope: workflows.suggestCommitScope(['notes.txt']),
      summary: 'Append world to notes'
    });
    assert.equal(drafted.ok, true);
    assert.equal(drafted.subject, 'feat: append world to notes');
    // "Approval": the exact message is committed, nothing else.
    assert.equal((await git(['commit', '-qm', drafted.subject])).code, 0);
    const log = await git(['log', '-1', '--format=%s']);
    assert.equal(log.stdout.trim(), 'feat: append world to notes');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// --- Pick 7: multi-file edits with preview ----------------------------

test('1.5 preview-changes: assemblePreview validates each patch and renders the combined preview', () => {
  const patchA = '@@ -1,2 +1,2 @@\n function oldName() {\n-  return 1;\n+  return 2;\n }\n';
  const out = workflows.assemblePreview([
    { path: 'src/a.js', patch: patchA },
    { path: 'src/b.js', patch: '@@ -1,1 +1,1 @@\n-oldName();\n+newName();\n' },
    { path: 'src/c.js', patch: 'not a diff at all' }
  ]);
  assert.equal(out.files.length, 3);
  assert.equal(out.valid, false, 'one bad patch invalidates the batch');
  assert.equal(out.files[0].added, 1);
  assert.equal(out.files[0].removed, 1);
  assert.equal(out.files[0].hunks, 1);
  assert.equal(out.files[2].valid, false);
  assert.match(out.files[2].error, /unified diff/);
  assert.match(out.combined, /src\/a\.js/);
  assert.equal(workflows.assemblePreview([]).valid, false, 'an empty change set is not a preview');
  assert.equal(workflows.assemblePreview([{ path: 'src/a.js', patch: patchA }]).valid, true);
});

// --- Pick 10: API testing with history --------------------------------

test('1.5 api-request: redactHeaders strips auth headers and nothing else; scrubSecrets strips token-shaped values', () => {
  const redacted = apiRequest.redactHeaders({ Authorization: 'Bearer abc123', 'X-Api-Key': 'k', 'Content-Type': 'application/json', 'X-Custom': 'keep' });
  assert.equal(redacted.Authorization, '[REDACTED]');
  assert.equal(redacted['X-Api-Key'], '[REDACTED]');
  assert.equal(redacted['Content-Type'], 'application/json');
  assert.equal(redacted['X-Custom'], 'keep');
  assert.match(apiRequest.scrubSecrets('token ghp_abcdefghij1234567890 here'), /\[REDACTED\]/);
  assert.match(apiRequest.scrubSecrets('Bearer sk-abcdefghij1234567890'), /Bearer \[REDACTED\]/);
  assert.equal(apiRequest.scrubSecrets('plain body, no secrets'), 'plain body, no secrets');
});

test('1.5 api-request: appendHistory caps at 50 and stores entries redacted', () => {
  let history = [];
  for (let i = 0; i < 55; i++) {
    history = apiRequest.appendHistory(history, { method: 'GET', url: 'https://example.com/' + i, headers: { Authorization: 'Bearer secret' + i }, status: 200 });
  }
  assert.equal(history.length, 50);
  assert.equal(history[0].url, 'https://example.com/5', 'oldest entries dropped first');
  assert.equal(history[49].url, 'https://example.com/54');
  assert.ok(history.every((e) => e.headers.Authorization === '[REDACTED]'));
});

test('1.5 api-request e2e: GET and POST round-trip against a stub server; the recorded entry replays', async () => {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.url === '/users') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify([{ id: 1, name: 'Ada' }])); }
      else if (req.url === '/echo' && req.method === 'POST') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ echoed: body })); }
      else { res.statusCode = 404; res.end('not found'); }
    });
  });
  const port = await listen(server);
  try {
    const client = apiRequest.createApiClient({});
    const get = await client.request({ method: 'GET', url: 'http://127.0.0.1:' + port + '/users' });
    assert.equal(get.status, 200);
    assert.deepEqual(JSON.parse(get.body), [{ id: 1, name: 'Ada' }]);
    assert.ok(get.durationMs >= 0);
    const post = await client.request({ method: 'POST', url: 'http://127.0.0.1:' + port + '/echo', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer do-not-store' }, body: JSON.stringify({ hello: 'world' }) });
    assert.equal(post.status, 200);
    assert.deepEqual(JSON.parse(post.body), { echoed: JSON.stringify({ hello: 'world' }) });
    const notFound = await client.request({ method: 'GET', url: 'http://127.0.0.1:' + port + '/nope' });
    assert.equal(notFound.status, 404, 'an HTTP error status is an API answer, not a failure');
    assert.equal(notFound.ok, true);
    await assert.rejects(client.request({ method: 'FETCH', url: 'http://127.0.0.1:' + port + '/users' }), /Method must be/);
    // History: the recorded GET replays to the same status.
    let history = apiRequest.appendHistory([], { method: get.method, url: get.url, headers: { Authorization: 'Bearer do-not-store' }, status: get.status });
    assert.equal(history[0].headers.Authorization, '[REDACTED]');
    const replay = await client.request({ method: history[0].method, url: history[0].url });
    assert.equal(replay.status, history[0].status);
  } finally { server.close(); }
});

test('1.5 api-request: the allowlist rule refuses IP-literal and localhost URLs, so api-request cannot bypass web-fetch rules', () => {
  assert.equal(tools.isAllowedDomain('http://127.0.0.1:9999/x', ['example.com']), false);
  assert.equal(tools.isAllowedDomain('http://localhost/x', ['example.com']), false);
  assert.equal(tools.isAllowedDomain('https://api.example.com/x', ['example.com']), true);
  assert.equal(tools.isAllowedDomain('https://evil.com/x', ['example.com']), false);
});

// --- Pick 12: code search upgrade -------------------------------------

test('1.5 search-code: matchRegexLines returns line numbers with ±context; long lines are skipped, not hung on', () => {
  const content = [
    'function calculateTotal(items) {',
    '  let total = 0;',
    '  for (const it of items) total += it.price;',
    '  return total;',
    '}',
    '',
    'const t = calculateTotal(cart);',
    'const u = calculateTotal([]);'
  ].join('\n');
  const out = dataTools.matchRegexLines(content, /calculateTotal\(/, 2);
  assert.equal(out.matches.length, 3);
  assert.equal(out.matches[0].line, 1);
  assert.deepEqual(out.matches[0].contextAfter.map((c) => c.line), [2, 3]);
  assert.equal(out.matches[2].line, 8);
  assert.deepEqual(out.matches[2].contextBefore.map((c) => c.line), [6, 7]);
  assert.equal(dataTools.matchRegexLines(content, /calculateTotal\(/, 0).matches[0].contextBefore.length, 0);
  assert.equal(dataTools.matchRegexLines(content, /nope/, 3).matches.length, 0);
  const long = 'x'.repeat(10001) + 'calculateTotal(' + '\n' + 'calculateTotal(';
  const outLong = dataTools.matchRegexLines(long, /calculateTotal\(/, 0);
  assert.equal(outLong.skippedLongLines, 1, 'the 10,001-char line is skipped');
  assert.equal(outLong.matches.length, 1, 'the short line still matches');
});

test('1.5 search-code e2e: find a symbol definition and all call sites in a fixture repo, with a file-type filter', () => {
  const dir = scratch();
  try {
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'calc.js'),
      'function calculateTotal(items) {\n  return items.reduce((s, i) => s + i.price, 0);\n}\nmodule.exports = { calculateTotal };\n');
    fs.writeFileSync(path.join(dir, 'src', 'order.js'),
      "const { calculateTotal } = require('./calc');\nconst a = calculateTotal(cart);\nconst b = calculateTotal([]);\n");
    fs.writeFileSync(path.join(dir, 'src', 'notes.py'), '# calculateTotal is also mentioned in a python comment\n');
    // Walk the fixture the way main.js does: .js only.
    const found = [];
    for (const f of ['src/calc.js', 'src/order.js']) {
      const content = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const m of dataTools.matchRegexLines(content, /calculateTotal/, 0).matches) found.push({ file: f, line: m.line, text: m.text.trim() });
    }
    assert.equal(found.length, 5, 'definition + export + import + 2 call sites');
    assert.deepEqual([found[0].file, found[0].line], ['src/calc.js', 1]);
    assert.deepEqual([found[2].file, found[2].line], ['src/order.js', 1]);
    assert.deepEqual([found[4].file, found[4].line], ['src/order.js', 3]);
    // File-type filter: the .py mention is excluded by the .js filter.
    const py = dataTools.matchRegexLines(fs.readFileSync(path.join(dir, 'src', 'notes.py'), 'utf8'), /calculateTotal/, 0);
    assert.equal(py.matches.length, 1, 'the mention exists in the .py file — the filter, not the matcher, excludes it');
    // 200-match cap, as main.js applies it.
    const big = Array.from({ length: 250 }, () => '// TODO: fix this').join('\n');
    const many = dataTools.matchRegexLines(big, /TODO/, 0).matches.slice(0, 200);
    assert.equal(many.length, 200);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// --- Pick 7 e2e: multi-file preview -> apply -> verify -> undo --------

test('1.5 preview-changes e2e: rename across 3 files, verify, then undo via checkpoints', async () => {
  const dir = scratch();
  const userData = scratch();
  try {
    for (const [name, body] of [
      ['a.js', 'function oldName() {\n  return 1;\n}\nmodule.exports = { oldName };\n'],
      ['b.js', "const { oldName } = require('./a');\nconsole.log(oldName());\n"],
      ['c.js', "const { oldName } = require('./a');\nconsole.log(oldName() + 1);\n"]
    ]) fs.writeFileSync(path.join(dir, name), body);
    const changes = [
      { path: 'a.js', patch: '@@ -1,3 +1,3 @@\n-function oldName() {\n+function newName() {\n   return 1;\n }\n-module.exports = { oldName };\n+module.exports = { newName };\n' },
      { path: 'b.js', patch: '@@ -1,2 +1,2 @@\n-const { oldName } = require(\'./a\');\n+const { newName } = require(\'./a\');\n-console.log(oldName());\n+console.log(newName());\n' },
      { path: 'c.js', patch: '@@ -1,2 +1,2 @@\n-const { oldName } = require(\'./a\');\n+const { newName } = require(\'./a\');\n-console.log(oldName() + 1);\n+console.log(newName() + 1);\n' }
    ];
    const preview = workflows.assemblePreview(changes);
    assert.equal(preview.valid, true, 'all three patches are well-formed');
    assert.equal(preview.files.length, 3);
    // Checkpoint each file, then apply (the main.js dry-run + apply
    // order: applySimplePatch refuses a patch whose context misses).
    const cps = {};
    for (const ch of changes) {
      const full = path.join(dir, ch.path);
      cps[ch.path] = checkpoints.snapshot(userData, full, 'preview-changes');
      const original = fs.readFileSync(full, 'utf8');
      const r = dataTools.applySimplePatch(original, ch.patch);
      assert.equal(r.ok, true, ch.path + ': ' + (r.error || ''));
      fs.writeFileSync(full, r.content);
    }
    for (const f of ['a.js', 'b.js', 'c.js']) {
      assert.match(fs.readFileSync(path.join(dir, f), 'utf8'), /newName/);
      assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /oldName/);
    }
    const checked = await runCmd('node', ['--check', path.join(dir, 'a.js')]);
    assert.equal(checked.code, 0);
    const ran = await runCmd('node', [path.join(dir, 'b.js')]);
    assert.equal(ran.code, 0);
    assert.equal(ran.stdout.trim(), '1');
    // Undo: restore every checkpoint from the batch.
    for (const f of ['a.js', 'b.js', 'c.js']) {
      const cp = checkpoints.read(userData, cps[f]);
      fs.writeFileSync(path.join(dir, f), Buffer.from(cp.contentBase64, 'base64').toString('utf8'));
      assert.match(fs.readFileSync(path.join(dir, f), 'utf8'), /oldName/);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(userData, { recursive: true, force: true }); }
});

// --- Rule (c): breaker exemption for repeatable tools ------------------

test('1.5 breaker: run-tests called 3x with identical args executes 3 times and never trips', async () => {
  let executions = 0;
  const RUN_TESTS = [{ id: 'run-tests', name: 'run-tests', description: 'Run tests.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } }];
  let calls = 0;
  const chat = async () => {
    calls++;
    if (calls <= 3) return { text: '', toolCalls: [{ id: 'c' + calls, name: 'run-tests', args: { path: '/repo' } }], usage: { promptTokens: 10, completionTokens: 5 } };
    return { text: 'Tests are green.', toolCalls: [], usage: { promptTokens: 10, completionTokens: 5 } };
  };
  const execute = async () => { executions++; return { ok: true, data: { passed: 3, failed: 0 } }; };
  const out = await agentLoop.runAgentLoop({
    chat, execute, tools: RUN_TESTS,
    messages: [{ role: 'user', content: 'Run the tests until green.' }],
    mode: 'function-calling', maxSteps: 6, retryDelays: [1, 1]
  });
  assert.equal(executions, 3, 'each identical run-tests call executes fresh — the result may have changed');
  assert.equal(out.steps.length, 3, 'every execution is recorded as a step');
  assert.equal(out.breakerTripped, false);
  assert.equal(out.error, null);
  assert.equal(out.finalAnswer, 'Tests are green.');
  assert.equal(out.interventions.filter((i) => i.type === 'repeat-breaker').length, 0);
});

test('1.5 breaker: the exemption covers exactly the six new tools + run-tests, and pure tools still trip', async () => {
  assert.deepEqual(Object.keys(agentLoop.REPEATABLE_TOOLS).sort(),
    ['api-request', 'lint-run', 'preview-changes', 'read-log', 'review-pr', 'run-tests', 'search-code']);
  // Control: a pure tool still trips on the 3rd identical call.
  let executions = 0;
  const CALC = [{ id: 'calculator', name: 'calculator', description: 'Calculate.', parameters: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] } }];
  const chat = async () => ({ text: '', toolCalls: [{ id: 'c1', name: 'calculator', args: { expression: '2+2' } }], usage: { promptTokens: 10, completionTokens: 5 } });
  const execute = async () => { executions++; return { ok: true, data: '4' }; };
  const out = await agentLoop.runAgentLoop({
    chat, execute, tools: CALC,
    messages: [{ role: 'user', content: 'Work out 2+2.' }],
    mode: 'function-calling', maxSteps: 6, retryDelays: [1, 1]
  });
  assert.equal(executions, 1);
  assert.equal(out.breakerTripped, true);
  assert.match(out.error, /repeat-call circuit breaker tripped/);
});

// --- v1.8.0: redirect guard (audit S8) -----------------------------------
// A stub fetchImpl: routes map a URL to { status, location?, body }.
// The client must re-validate every redirect hop against the
// caller's allowlist instead of following fetch()'s default.

function stubFetchImpl(routes, seen) {
  return async (url, init) => {
    (seen || []).push({ url, method: (init && init.method) || 'GET', redirect: init && init.redirect });
    const route = routes[url];
    if (!route) throw new Error('stub fetch: unexpected URL ' + url);
    return {
      status: route.status,
      headers: {
        get: (name) => (String(name).toLowerCase() === 'location' ? (route.location || null) : null),
        forEach: () => {}
      },
      text: async () => route.body || ''
    };
  };
}

const allowExample = (u) => String(u).startsWith('https://allowed.example/');

test('1.8 api-request: a redirect to another allowlisted URL is followed', async () => {
  const seen = [];
  const client = apiRequest.createApiClient({
    isAllowedUrl: allowExample,
    fetchImpl: stubFetchImpl({
      'https://allowed.example/a': { status: 302, location: 'https://allowed.example/b' },
      'https://allowed.example/b': { status: 200, body: 'final' }
    }, seen)
  });
  const res = await client.request({ method: 'GET', url: 'https://allowed.example/a' });
  assert.equal(res.status, 200);
  assert.equal(res.body, 'final');
  assert.equal(res.url, 'https://allowed.example/b');
  assert.deepEqual(seen.map((s) => s.url), ['https://allowed.example/a', 'https://allowed.example/b']);
  assert.ok(seen.every((s) => s.redirect === 'manual'), 'every hop is fetched with redirect:manual');
});

test('1.8 api-request: a redirect to a non-allowlisted URL (loopback SSRF) is refused', async () => {
  const client = apiRequest.createApiClient({
    isAllowedUrl: allowExample,
    fetchImpl: stubFetchImpl({
      'https://allowed.example/a': { status: 302, location: 'http://127.0.0.1:8080/admin' }
    })
  });
  await assert.rejects(
    client.request({ method: 'GET', url: 'https://allowed.example/a' }),
    /Redirect refused/
  );
});

test('1.8 api-request: with no validator, redirects are NOT followed', async () => {
  const client = apiRequest.createApiClient({
    fetchImpl: stubFetchImpl({
      'https://allowed.example/a': { status: 302, location: 'https://allowed.example/b' }
    })
  });
  const res = await client.request({ method: 'GET', url: 'https://allowed.example/a' });
  assert.equal(res.status, 302, 'the 3xx itself is the answer when no validator is given');
});

test('1.8 api-request: a redirect loop stops after 5 hops', async () => {
  const client = apiRequest.createApiClient({
    isAllowedUrl: allowExample,
    fetchImpl: stubFetchImpl({
      'https://allowed.example/a': { status: 302, location: 'https://allowed.example/b' },
      'https://allowed.example/b': { status: 302, location: 'https://allowed.example/a' }
    })
  });
  await assert.rejects(
    client.request({ method: 'GET', url: 'https://allowed.example/a' }),
    /Too many redirects/
  );
});

test('1.8 api-request: a 303 turns a POST into a GET with no body', async () => {
  const seen = [];
  const client = apiRequest.createApiClient({
    isAllowedUrl: allowExample,
    fetchImpl: stubFetchImpl({
      'https://allowed.example/submit': { status: 303, location: 'https://allowed.example/done' },
      'https://allowed.example/done': { status: 200, body: 'ok' }
    }, seen)
  });
  const res = await client.request({ method: 'POST', url: 'https://allowed.example/submit', body: '{"x":1}' });
  assert.equal(res.status, 200);
  assert.equal(seen[1].method, 'GET');
});

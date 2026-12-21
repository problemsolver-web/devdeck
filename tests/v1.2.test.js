// DevDeck v1.2.0 tests — registry growth, GitHub client (stub server),
// git-write validation, data tools, policy categories, benchmark files.
// Pure modules only (no Electron): src/tools.js, src/github.js,
// src/data-tools.js, src/pc-policy.js, src/integrations.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFile } = require('node:child_process');

const tools = require('../src/tools');
const github = require('../src/github');
const dataTools = require('../src/data-tools');
const policy = require('../src/pc-policy');
const integrations = require('../src/integrations');

// ---------- registry: 42 -> 80 -> 86 (v1.5.0 adds six) ----------
test('v1.2: registry has 60+ tools', () => {
  assert.ok(tools.list().length >= 60, 'expected 60+ tools, got ' + tools.list().length);
  assert.equal(tools.list().length, 86);
});

test('v1.2: all new 1.2.0 tools are present', () => {
  const required = [
    'git-add', 'git-commit', 'git-branch-create', 'git-checkout', 'git-merge',
    'github-list-repos', 'github-list-issues', 'github-list-prs',
    'github-create-issue', 'github-comment-issue', 'github-pr-diff',
    'web-fetch-text', 'json-parse', 'json-query', 'yaml-parse', 'csv-analyze',
    'image-info', 'hash-file', 'base64-encode', 'base64-decode', 'url-encode',
    'url-decode', 'uuid-generate', 'random-password', 'process-kill',
    'env-inspect', 'env-var-get', 'uptime', 'memory-usage', 'cpu-usage',
    'file-watch-info', 'clipboard-read', 'run-tests', 'diff-files',
    'zip-create', 'apply-patch', 'timer-set', 'list-timers'
  ];
  assert.equal(required.length, 38);
  for (const id of required) assert.ok(tools.get(id), 'missing tool ' + id);
});

test('v1.2: every high-risk new tool requires approval', () => {
  for (const id of ['git-commit', 'git-merge', 'github-create-issue', 'github-comment-issue', 'process-kill', 'run-tests', 'apply-patch', 'zip-create']) {
    assert.equal(tools.get(id).requiresApproval, true, id + ' must require approval');
  }
  assert.equal(tools.get('github-list-repos').requiresApproval, false);
  assert.equal(tools.get('git-branch-create').requiresApproval, true);
});

test('v1.2: new tools validate their args', () => {
  assert.equal(tools.validateArgs(tools.get('git-commit'), { path: '/tmp/r' }).ok, false);
  assert.equal(tools.validateArgs(tools.get('git-commit'), { path: '/tmp/r', message: 'fix' }).ok, true);
  assert.equal(tools.validateArgs(tools.get('github-comment-issue'), { owner: 'a', repo: 'b', number: 'x', body: 'hi' }).ok, false);
  assert.equal(tools.validateArgs(tools.get('github-comment-issue'), { owner: 'a', repo: 'b', number: 3, body: 'hi' }).ok, true);
  assert.equal(tools.validateArgs(tools.get('json-query'), { text: '{}' }).ok, false);
  assert.equal(tools.validateArgs(tools.get('timer-set'), { label: 'tea', seconds: 60 }).ok, true);
});

// ---------- policy: new categories + git validation ----------
test('v1.2 policy: new actions map to the right approval category', () => {
  assert.equal(policy.categoryForAction('git-add'), 'edit');
  assert.equal(policy.categoryForAction('git-commit'), 'edit');
  assert.equal(policy.categoryForAction('git-merge'), 'edit');
  assert.equal(policy.categoryForAction('apply-patch'), 'edit');
  assert.equal(policy.categoryForAction('zip-create'), 'edit');
  assert.equal(policy.categoryForAction('process-kill'), 'run');
  assert.equal(policy.categoryForAction('run-tests'), 'run');
  assert.equal(policy.categoryForAction('github-list-repos'), 'network');
  assert.equal(policy.categoryForAction('github-create-issue'), 'network');
  assert.equal(policy.categoryForAction('web-fetch-text'), 'network');
  assert.equal(policy.categoryForAction('json-parse'), 'read');
  assert.equal(policy.categoryForAction('yaml-parse'), 'read');
  assert.equal(policy.categoryForAction('csv-analyze'), 'read');
  assert.equal(policy.categoryForAction('hash-file'), 'read');
  assert.equal(policy.categoryForAction('timer-set'), 'read');
  assert.equal(policy.categoryForAction('clipboard-read'), 'read');
  assert.equal(policy.categoryForAction('diff-files'), 'read');
});

test('v1.2 policy: branch names are validated, flags and paths rejected', () => {
  assert.equal(policy.isValidBranchName('feature/login'), true);
  assert.equal(policy.isValidBranchName('fix-1.2'), true);
  assert.equal(policy.isValidBranchName('a_b-c.d/e'), true);
  assert.equal(policy.isValidBranchName('--force'), false);
  assert.equal(policy.isValidBranchName('../escape'), false);
  assert.equal(policy.isValidBranchName('a..b'), false);
  assert.equal(policy.isValidBranchName('/lead'), false);
  assert.equal(policy.isValidBranchName('trail/'), false);
  assert.equal(policy.isValidBranchName('has space'), false);
  assert.equal(policy.isValidBranchName(''), false);
  assert.equal(policy.isValidBranchName('a//b'), false);
});

test('v1.2 policy: commit messages must be non-empty and <= 500 chars', () => {
  assert.equal(policy.validateCommitMessage('fix the bug').ok, true);
  assert.equal(policy.validateCommitMessage('').ok, false);
  assert.equal(policy.validateCommitMessage('   ').ok, false);
  assert.equal(policy.validateCommitMessage('x'.repeat(501)).ok, false);
  assert.equal(policy.validateCommitMessage('x'.repeat(500)).ok, true);
});

test('v1.2 policy: process-kill allowlist and safe env vars', () => {
  assert.ok(policy.ALLOWED_KILL_PROCESSES.length > 0);
  assert.equal(policy.isAllowedKillProcess('explorer.exe'), false);
  assert.equal(policy.isAllowedKillProcess('chrome.exe'), false);
  assert.equal(policy.isSafeEnvVar('NUMBER_OF_PROCESSORS'), true);
  assert.equal(policy.isSafeEnvVar('OS'), true);
  assert.equal(policy.isSafeEnvVar('PATH'), false);
  assert.equal(policy.isSafeEnvVar('GITHUB_TOKEN'), false);
  assert.equal(policy.isSafeEnvVar('HOME'), false);
});

// ---------- data tools ----------
test('v1.2 data: stripHtml extracts readable text', () => {
  const out = dataTools.stripHtml('<html><head><style>.x{}</style></head><body><h1>Hi</h1><p>Hello <b>world</b></p><script>alert(1)</script></body></html>');
  assert.ok(out.includes('Hi'));
  assert.ok(out.includes('Hello world'));
  assert.ok(!out.includes('<h1>') && !out.includes('alert(1)'));
});

test('v1.2 data: jsonQuery walks dot paths and reports misses', () => {
  assert.deepEqual(dataTools.jsonQuery({ user: { name: 'Polash' } }, 'user.name'), { ok: true, value: 'Polash' });
  assert.equal(dataTools.jsonQuery({ a: 1 }, 'b').ok, false);
  assert.equal(dataTools.jsonQuery({ a: { b: 2 } }, 'a.b.c').ok, false);
  assert.equal(dataTools.jsonQuery({ a: 1 }, '').ok, false);
});

test('v1.2 data: yamlParse handles maps, nesting and lists; refuses anchors', () => {
  const r = dataTools.yamlParse('name: devdeck\nport: 49200\ndebug: true\ntags:\n  - a\n  - b\nnested:\n  key: value\n');
  assert.equal(r.ok, true);
  assert.equal(r.value.name, 'devdeck');
  assert.equal(r.value.port, 49200);
  assert.equal(r.value.debug, true);
  assert.deepEqual(r.value.tags, ['a', 'b']);
  assert.equal(r.value.nested.key, 'value');
  const bad = dataTools.yamlParse('a: &x 1\nb: *x\n');
  assert.equal(bad.ok, false);
  assert.ok(bad.error.includes('anchor') || bad.error.includes('not supported'));
});

test('v1.2 data: csvAnalyze counts rows/cols and stats for numeric columns', () => {
  const r = dataTools.csvAnalyze('name,score\namy,10\nbob,20\ncy,30\n');
  assert.equal(r.ok, true);
  assert.equal(r.rows, 3);
  assert.equal(r.cols, 2);
  const score = r.columns.find((c) => c.name === 'score');
  assert.equal(score.numeric, true);
  assert.equal(score.min, 10);
  assert.equal(score.max, 30);
  assert.equal(score.mean, 20);
  assert.equal(r.columns.find((c) => c.name === 'name').numeric, false);
  assert.equal(dataTools.csvAnalyze('only-header\n').ok, false);
});

test('v1.2 data: imageInfo reads PNG dimensions from header bytes', () => {
  // Minimal 1x1 PNG header (signature + IHDR with width/height).
  const buf = Buffer.alloc(33);
  buf.writeUInt8(0x89, 0); buf.writeUInt8(0x50, 1); buf.writeUInt8(0x4E, 2); buf.writeUInt8(0x47, 3);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(800, 16);
  buf.writeUInt32BE(600, 20);
  const r = dataTools.imageInfo(buf);
  assert.equal(r.ok, true);
  assert.equal(r.format, 'png');
  assert.equal(r.width, 800);
  assert.equal(r.height, 600);
  assert.equal(dataTools.imageInfo(Buffer.from('not an image')).ok, false);
});

test('v1.2 data: diffLines reports added and removed lines', () => {
  const d = dataTools.diffLines('a\nb\nc\n', 'a\nB\nc\nd\n');
  assert.deepEqual(d.removed, ['b']);
  assert.deepEqual(d.added, ['B', 'd']);
  assert.equal(d.same, 2);
});

test('v1.2 data: applySimplePatch applies a hunk and refuses a mismatch', () => {
  const patch = '--- a.txt\n+++ b.txt\n@@ -1,3 +1,3 @@\n line1\n-old\n+new\n line3\n';
  const r = dataTools.applySimplePatch('line1\nold\nline3\n', patch);
  assert.equal(r.ok, true);
  assert.equal(r.content, 'line1\nnew\nline3\n');
  const bad = dataTools.applySimplePatch('line1\nDIFFERENT\nline3\n', patch);
  assert.equal(bad.ok, false);
  assert.equal(dataTools.applySimplePatch('x\n', 'no hunks here').ok, false);
});

// ---------- GitHub client against a local stub server ----------
function startGithubStub() {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', accept: req.headers.accept || '', body });
      if (req.url === '/user/repos?per_page=50&sort=updated') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([{ name: 'devdeck', full_name: 'polash/devdeck', private: false, description: 'd', html_url: 'https://github.com/polash/devdeck', updated_at: '2026-11-28T00:00:00Z' }]));
      } else if (req.url === '/repos/o/r/issues?state=open&per_page=30') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([
          { number: 1, title: 'Bug', state: 'open', html_url: 'https://x/1', user: { login: 'a' }, labels: [{ name: 'bug' }] },
          { number: 2, title: 'PR title', state: 'open', html_url: 'https://x/2', user: { login: 'b' }, labels: [], pull_request: {} }
        ]));
      } else if (req.url === '/repos/o/r/pulls?state=open&per_page=30') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([{ number: 5, title: 'Feat', state: 'open', html_url: 'https://x/5', user: { login: 'a' }, head: { ref: 'feat' }, base: { ref: 'main' } }]));
      } else if (req.method === 'POST' && req.url === '/repos/o/r/issues') {
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ number: 9, title: JSON.parse(body).title, html_url: 'https://x/9', state: 'open' }));
      } else if (req.method === 'POST' && req.url === '/repos/o/r/issues/9/comments') {
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 42, html_url: 'https://x/c/42', body: JSON.parse(body).body }));
      } else if (req.url === '/repos/o/r/pulls/5') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('diff --git a/f.txt b/f.txt\n+hello\n');
      } else {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Not Found' }));
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, seen }));
  });
}

test('v1.2 github: listRepos/issues/PRs hit the right paths with an Authorization header', async () => {
  const { server, port, seen } = await startGithubStub();
  try {
    const client = github.createClient({ token: 'ghp_testtoken1234567890', baseUrl: 'http://127.0.0.1:' + port });
    const repos = await client.listRepos();
    assert.equal(repos.length, 1);
    assert.equal(repos[0].full_name, 'polash/devdeck');
    const issues = await client.listIssues('o', 'r');
    assert.equal(issues.length, 1, 'pull requests must be filtered out of issues');
    assert.equal(issues[0].number, 1);
    const prs = await client.listPRs('o', 'r');
    assert.equal(prs.length, 1);
    assert.equal(prs[0].head, 'feat');
    for (const call of seen) {
      assert.equal(call.auth, 'Bearer ghp_testtoken1234567890', call.url + ' missing Authorization header');
    }
    assert.ok(seen.some((s) => s.url === '/user/repos?per_page=50&sort=updated'));
    assert.ok(seen.some((s) => s.url === '/repos/o/r/issues?state=open&per_page=30'));
  } finally { server.close(); }
});

test('v1.2 github: createIssue/comment/PR-diff write and read through the stub', async () => {
  const { server, port, seen } = await startGithubStub();
  try {
    const client = github.createClient({ token: 'ghp_testtoken1234567890', baseUrl: 'http://127.0.0.1:' + port });
    const issue = await client.createIssue('o', 'r', 'Hello', 'body text');
    assert.equal(issue.number, 9);
    const comment = await client.commentOnIssue('o', 'r', 9, 'nice');
    assert.equal(comment.id, 42);
    const pr = await client.getPRDiff('o', 'r', 5);
    assert.ok(pr.diff.includes('diff --git'));
    assert.equal(pr.number, 5);
    const diffCall = seen.find((s) => s.url === '/repos/o/r/pulls/5');
    assert.ok(diffCall.accept.includes('application/vnd.github.diff'), 'PR diff must ask for the diff media type');
  } finally { server.close(); }
});

test('v1.2 github: missing token is a plain error; tokens are redacted from errors', async () => {
  const client = github.createClient({ token: '', baseUrl: 'http://127.0.0.1:9' });
  await assert.rejects(client.listRepos(), /GITHUB_TOKEN/);
  assert.equal(github.tokenFromEnv({ GITHUB_TOKEN: 'ghp_abc' }), 'ghp_abc');
  assert.equal(github.tokenFromEnv({ DREAM_GITHUB_TOKEN: 'ghp_xyz' }), 'ghp_xyz');
  assert.equal(github.tokenFromEnv({}), '');
  const redacted = github.redactError('failed with ghp_abcdefghijklmnopqrstuvwxyz1234 inside');
  assert.ok(!redacted.includes('ghp_abcdefghijklmnopqrstuvwxyz1234'));
  assert.ok(redacted.includes('[REDACTED]'));
  assert.equal(github.isValidOwnerRepo('octo-cat_1.2'), true);
  assert.equal(github.isValidOwnerRepo('bad owner!'), false);
  assert.equal(github.isValidOwnerRepo('../../etc'), false);
  const client2 = github.createClient({ token: 'ghp_testtoken1234567890', baseUrl: 'http://127.0.0.1:9' });
  assert.throws(() => client2.createIssue('o', 'r', '', 'x'), /title/);
  assert.throws(() => client2.listIssues('bad owner', 'r'), /Invalid GitHub owner/);
  assert.throws(() => client2.commentOnIssue('o', 'r', 'abc', 'hi'), /Issue number/);
});

// ---------- git write workflow (real git, scratch repo) ----------
function git(cwd, args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout: 15000 }, (err, stdout, stderr) => {
      resolve({ ok: !err, output: String(stdout || ''), error: String(stderr || '') });
    });
  });
}

test('v1.2 git: add/commit/branch/checkout/merge work end to end in a scratch repo', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devdeck-git-'));
  try {
    assert.equal(policy.isGitRepoDir(dir), false);
    let r = await git(dir, ['init', '-q']);
    assert.equal(r.ok, true);
    assert.equal(policy.isGitRepoDir(dir), true);
    await git(dir, ['config', 'user.email', 't@devdeck.local']);
    await git(dir, ['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
    r = await git(dir, ['add', 'a.txt']);
    assert.equal(r.ok, true);
    r = await git(dir, ['commit', '-q', '-m', 'initial']);
    assert.equal(r.ok, true);
    r = await git(dir, ['checkout', '-q', '-b', 'feature']);
    assert.equal(r.ok, true);
    fs.writeFileSync(path.join(dir, 'b.txt'), 'two\n');
    await git(dir, ['add', 'b.txt']);
    r = await git(dir, ['commit', '-q', '-m', 'feature']);
    assert.equal(r.ok, true);
    const branches = (await git(dir, ['branch', '--show-current'])).output.trim();
    assert.equal(branches, 'feature');
    r = await git(dir, ['checkout', '-q', 'master']);
    if (!r.ok) r = await git(dir, ['checkout', '-q', 'main']);
    assert.equal(r.ok, true);
    r = await git(dir, ['merge', '--no-ff', '-m', 'merge feature', 'feature']);
    assert.equal(r.ok, true);
    assert.ok(fs.existsSync(path.join(dir, 'b.txt')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('v1.2 git: a merge conflict is detectable (CONFLICT in output) and must not be auto-resolved', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devdeck-git-'));
  try {
    await git(dir, ['init', '-q']);
    await git(dir, ['config', 'user.email', 't@devdeck.local']);
    await git(dir, ['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(dir, 'f.txt'), 'base\n');
    await git(dir, ['add', 'f.txt']);
    await git(dir, ['commit', '-q', '-m', 'base']);
    await git(dir, ['checkout', '-q', '-b', 'feature']);
    fs.writeFileSync(path.join(dir, 'f.txt'), 'feature change\n');
    await git(dir, ['add', 'f.txt']);
    await git(dir, ['commit', '-q', '-m', 'feature']);
    let r = await git(dir, ['checkout', '-q', 'master']);
    if (!r.ok) r = await git(dir, ['checkout', '-q', 'main']);
    fs.writeFileSync(path.join(dir, 'f.txt'), 'master change\n');
    await git(dir, ['add', 'f.txt']);
    await git(dir, ['commit', '-q', '-m', 'master']);
    r = await git(dir, ['merge', 'feature']);
    assert.equal(r.ok, false, 'conflicting merge must fail');
    assert.ok((r.output + r.error).includes('CONFLICT'), 'merge output must contain CONFLICT');
    const status = await git(dir, ['status', '--porcelain']);
    assert.ok(status.output.split('\n').some((l) => /^(UU|AA) /.test(l)), 'conflicted file must be listed by git status');
    assert.ok(fs.readFileSync(path.join(dir, 'f.txt'), 'utf8').includes('<<<<<<<'), 'conflict markers must still be in the file — nothing auto-resolved it');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- integrations + benchmark artefacts ----------
test('v1.2: GitHub is built-in and Local Git lists the write tools', () => {
  const gh = integrations.get('github');
  assert.equal(gh.status, 'built-in');
  assert.ok(gh.tools.includes('github-create-issue'));
  const git = integrations.get('local-git');
  assert.ok(git.tools.includes('git-commit'));
  assert.ok(git.tools.includes('git-merge'));
  assert.equal(integrations.builtIn().length, 4);
  assert.equal(integrations.mcpStubs().length, 3);
});

test('v1.2: benchmark tasks file has 12 tasks and the 1.1.0 baseline exists', () => {
  const tasks = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'benchmarks', 'tasks.json'), 'utf8')).tasks;
  assert.equal(tasks.length, 12);
  assert.ok(tasks.some((t) => t.id === 'git-workflow'));
  const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'benchmarks', 'results', '2026-11-28-baseline.json'), 'utf8'));
  assert.equal(baseline.version, '1.1.0');
  assert.equal(baseline.score, '11/12');
  assert.equal(baseline.tasks.find((t) => t.id === 'git-workflow').pass, false);
});

test('v1.2: SWE subset has 5 tasks, each failing before its fix', async () => {
  const subsetDir = path.join(__dirname, '..', 'benchmarks', 'swe-subset');
  const dirs = fs.readdirSync(subsetDir).filter((d) => d.startsWith('task-')).sort();
  assert.equal(dirs.length, 5);
  for (const d of dirs) {
    const taskDir = path.join(subsetDir, d);
    const task = JSON.parse(fs.readFileSync(path.join(taskDir, 'task.json'), 'utf8'));
    assert.ok(task.files.broken && task.files.fixed);
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'devdeck-swe-test-'));
    try {
      for (const [name, content] of Object.entries(task.files.broken)) fs.writeFileSync(path.join(work, name), content);
      fs.copyFileSync(path.join(taskDir, 'check.js'), path.join(work, 'test.js'));
      const before = await new Promise((resolve) => {
        execFile('node', ['test.js'], { cwd: work, timeout: 10000 }, (err) => resolve(!err));
      });
      assert.equal(before, false, d + ': test must FAIL on the broken files');
      for (const [name, content] of Object.entries(task.files.fixed)) fs.writeFileSync(path.join(work, name), content);
      const after = await new Promise((resolve) => {
        execFile('node', ['test.js'], { cwd: work, timeout: 10000 }, (err) => resolve(!err));
      });
      assert.equal(after, true, d + ': test must PASS after the fix');
    } finally { fs.rmSync(work, { recursive: true, force: true }); }
  }
});

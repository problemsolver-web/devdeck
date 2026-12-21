// DevDeck v1.1.0 tests — tools registry, router, integrations, screen policy.
// Pure modules only (no Electron): src/tools.js, src/router.js,
// src/integrations.js, src/screen.js, src/pc-policy.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const tools = require('../src/tools');
const router = require('../src/router');
const integrations = require('../src/integrations');
const screen = require('../src/screen');
const policy = require('../src/pc-policy');

// ---------- tools registry ----------
test('tools: registry has 40+ tools', () => {
  assert.ok(tools.list().length >= 40, 'expected 40+ tools, got ' + tools.list().length);
});

test('tools: every tool has required fields and a valid risk/category', () => {
  const ids = new Set();
  for (const t of tools.list()) {
    assert.equal(typeof t.id, 'string');
    assert.ok(t.id.length > 0);
    assert.ok(!ids.has(t.id), 'duplicate tool id: ' + t.id);
    ids.add(t.id);
    assert.equal(typeof t.name, 'string');
    assert.equal(typeof t.description, 'string');
    assert.ok(t.description.length > 10, t.id + ' description too short');
    assert.ok(tools.CATEGORIES.includes(t.category), t.id + ' bad category ' + t.category);
    assert.ok(['low', 'medium', 'high'].includes(t.risk), t.id + ' bad risk ' + t.risk);
    assert.ok(['bridge', 'local'].includes(t.execution), t.id + ' bad execution');
    assert.ok(Array.isArray(t.args));
    if (t.execution === 'bridge') assert.equal(typeof t.action, 'string');
  }
});

test('tools: all nine categories are represented', () => {
  const cats = new Set(tools.list().map((t) => t.category));
  for (const c of tools.CATEGORIES) assert.ok(cats.has(c), 'missing category ' + c);
});

test('tools: the required v1.1 tools are present', () => {
  const required = ['search-files', 'search-content', 'folder-tree', 'read-file', 'write-file', 'append-file',
    'git-status', 'git-log', 'git-diff', 'calculator', 'date-time', 'system-info', 'process-list',
    'open-app', 'screen-list', 'web-fetch', 'notes-search', 'routine-run', 'memory-search',
    'checkpoint-list', 'checkpoint-restore', 'mcp-call-tool'];
  for (const id of required) assert.ok(tools.get(id), 'missing tool ' + id);
});

test('tools: search finds tools by name, id, or category', () => {
  assert.ok(tools.search('git').length >= 4);
  assert.ok(tools.search('calculator').length >= 1);
  assert.equal(tools.search('').length, tools.list().length);
  assert.equal(tools.search('zzz-no-such-tool').length, 0);
});

test('tools 1.8: search ranks id/name/category matches above description-only matches', () => {
  // "git" used to surface "Random password" (it matches "digits" in
  // its description) among the git tools. Description-only matches
  // now sort after every id/name/category match.
  const results = tools.search('git');
  const randomPasswordAt = results.findIndex((t) => t.id === 'random-password');
  const lastStrongAt = results.reduce((last, t, i) => {
    const strong = t.id.includes('git') || t.name.toLowerCase().includes('git') || t.category.includes('git');
    return strong ? i : last;
  }, -1);
  assert.ok(randomPasswordAt > 0, 'random-password still matches, via its description');
  assert.ok(randomPasswordAt > lastStrongAt, 'a description-only match must rank after all id/name/category matches');
  assert.equal(lastStrongAt, 14, 'there are 15 strong matches (9 git-* + 6 github-*)');
  assert.ok(results.slice(0, 15).every((t) => t.id.includes('git') || t.category === 'git'), 'the first 15 results are the git tools');
});

test('tools: validateArgs refuses missing required args and wrong types', () => {
  const calc = tools.get('calculator');
  assert.equal(tools.validateArgs(calc, {}).ok, false);
  assert.equal(tools.validateArgs(calc, { expression: 42 }).ok, false);
  assert.equal(tools.validateArgs(calc, { expression: '2+2' }).ok, true);
  const wf = tools.get('write-file');
  assert.equal(tools.validateArgs(wf, { path: '/tmp/x.txt' }).ok, true); // content is optional
  assert.equal(tools.validateArgs(wf, {}).ok, false);
});

test('tools: validateArgs refuses a note path that is not .md/.txt', () => {
  const note = tools.get('create-note');
  assert.equal(tools.validateArgs(note, { path: 'C:/x/note.exe', content: 'hi' }).ok, false);
  assert.equal(tools.validateArgs(note, { path: 'C:/x/note.md', content: 'hi' }).ok, true);
});

test('tools: mapToAction maps bridge tools and returns null for local tools', () => {
  const calc = tools.get('calculator');
  assert.deepEqual(tools.mapToAction(calc, { expression: '2+2' }), { action: 'calculator', params: { expression: '2+2' } });
  assert.equal(tools.mapToAction(tools.get('routine-run'), { name: 'x' }), null);
  assert.deepEqual(tools.mapToAction(tools.get('list-windows'), {}), { action: 'screen-list', params: { type: 'window' } });
});

test('tools: web-fetch domain allowlist is off by default and exact/subdomain only', () => {
  assert.equal(tools.isAllowedDomain('https://example.com/a', []), false);
  assert.equal(tools.isAllowedDomain('https://example.com/a', ['example.com']), true);
  assert.equal(tools.isAllowedDomain('https://docs.example.com/a', ['example.com']), true);
  assert.equal(tools.isAllowedDomain('https://notexample.com/a', ['example.com']), false);
  assert.equal(tools.isAllowedDomain('https://example.com.evil.com/a', ['example.com']), false);
  assert.equal(tools.isAllowedDomain('https://localhost:49200/api', ['localhost']), false);
  assert.equal(tools.isAllowedDomain('https://127.0.0.1/x', ['127.0.0.1']), false);
  assert.equal(tools.isAllowedDomain('not a url', ['example.com']), false);
});

test('tools: calculator evaluates arithmetic and refuses code', () => {
  assert.deepEqual(tools.evaluateExpression('2+2'), { ok: true, value: 4 });
  assert.deepEqual(tools.evaluateExpression('(2+3)*4'), { ok: true, value: 20 });
  assert.equal(tools.evaluateExpression('10 / 4').value, 2.5);
  assert.equal(tools.evaluateExpression('2^10').value, 1024);
  assert.equal(tools.evaluateExpression('-5 + 3').value, -2);
  assert.equal(tools.evaluateExpression('10 % 3').value, 1);
  assert.equal(tools.evaluateExpression('1/0').ok, false);
  assert.equal(tools.evaluateExpression('process.exit()').ok, false);
  assert.equal(tools.evaluateExpression('2+').ok, false);
  assert.equal(tools.evaluateExpression('').ok, false);
  assert.equal(tools.evaluateExpression('alert(1)').ok, false);
});

// ---------- router ----------
test('router: classifyTask sorts simple, code, planning, and private tasks', () => {
  assert.equal(router.classifyTask('hello'), 'simple');
  assert.equal(router.classifyTask('hi'), 'simple');
  assert.equal(router.classifyTask('fix this bug in my function'), 'code');
  assert.equal(router.classifyTask('debug my script'), 'code');
  assert.equal(router.classifyTask('plan my roadmap for the app'), 'planning');
  assert.equal(router.classifyTask('research the best options and compare them'), 'planning');
  assert.equal(router.classifyTask('my password is hunter2, remember it'), 'private');
  assert.equal(router.classifyTask('here is my api key, keep it safe'), 'private');
  assert.equal(router.classifyTask('what is the capital of France'), 'standard');
  assert.equal(router.classifyTask(''), 'simple');
});

test('router: auto mode sends private tasks to Ollama on this PC', () => {
  const r = router.pick({ text: 'my bank password is secret', settings: { provider: 'openai', model: 'gpt-4o', routerMode: 'auto' } });
  assert.equal(r.taskType, 'private');
  assert.equal(r.primary, 'ollama');
  assert.ok(r.chain.includes('ollama'));
});

test('router: auto mode keeps coding tasks on the configured provider', () => {
  const r = router.pick({ text: 'refactor this function to be faster', settings: { provider: 'openai', model: 'gpt-4o', routerMode: 'auto' } });
  assert.equal(r.taskType, 'code');
  assert.equal(r.primary, 'openai');
  assert.equal(r.model, 'gpt-4o');
});

test('router: simple chat on an OpenAI provider uses the cheap model', () => {
  const r = router.pick({ text: 'hi', settings: { provider: 'openai', model: 'gpt-4o', routerMode: 'auto' } });
  assert.equal(r.taskType, 'simple');
  assert.equal(r.model, 'gpt-4o-mini');
});

test('router: local mode always picks Ollama first', () => {
  const r = router.pick({ text: 'hello', settings: { provider: 'openai', model: 'gpt-4o', routerMode: 'local' } });
  assert.equal(r.primary, 'ollama');
  assert.deepEqual(r.chain, ['ollama', 'demo']);
});

test('router: strong mode always uses the configured provider and model', () => {
  const r = router.pick({ text: 'hi', settings: { provider: 'openai', model: 'gpt-4o', routerMode: 'strong' } });
  assert.equal(r.primary, 'openai');
  assert.equal(r.model, 'gpt-4o');
});

test('router: fallback chain is OpenAI -> Ollama -> Demo and always ends at Demo', () => {
  assert.deepEqual(router.fallbackChain('openai'), ['openai', 'ollama', 'demo']);
  assert.deepEqual(router.fallbackChain('ollama'), ['ollama', 'demo']);
  assert.deepEqual(router.fallbackChain('demo'), ['demo', 'ollama']);
  assert.deepEqual(router.fallbackChain('custom'), ['custom', 'ollama', 'demo']);
});

test('router: provider labels are honest about cost and quality', () => {
  assert.equal(router.describeProvider('demo').cost, '$0');
  assert.ok(router.describeProvider('ollama').note.toLowerCase().includes('never leaves') || router.describeProvider('ollama').note.toLowerCase().includes('this pc'));
  assert.ok(router.describeProvider('openai').cost.toLowerCase().includes('pay per token'));
});

// ---------- integrations ----------
test('integrations: four built-in integrations work with no account or token broker', () => {
  const builtIn = integrations.builtIn();
  assert.equal(builtIn.length, 4);
  const ids = builtIn.map((i) => i.id).sort();
  assert.deepEqual(ids, ['github', 'local-files', 'local-git', 'web-fetch']);
  for (const ig of builtIn) {
    assert.ok(ig.requires.toLowerCase().includes('no account') || ig.requires.toLowerCase().includes('no token') || ig.requires.toLowerCase().includes('no token broker'));
    assert.ok(Array.isArray(ig.tools) && ig.tools.length > 0);
  }
  // GitHub is built-in in 1.2.0: real REST client, token from env only.
  const gh = integrations.get('github');
  assert.equal(gh.status, 'built-in');
  assert.ok(gh.tools.includes('github-list-repos'));
  assert.ok(gh.setup.join(' ').includes('GITHUB_TOKEN'));
});

test('integrations: Gmail, Calendar, Slack are MCP stubs, not fake connections', () => {
  const stubs = integrations.mcpStubs();
  assert.equal(stubs.length, 3);
  for (const ig of stubs) {
    assert.equal(ig.status, 'mcp');
    assert.ok(ig.setup.length >= 2, ig.id + ' needs real setup steps');
    assert.ok(ig.setup.join(' ').toLowerCase().includes('do not paste'), ig.id + ' must warn against pasting secrets');
    assert.ok(!ig.setup.join(' ').toLowerCase().includes('connect with one click'), ig.id + ' must not promise one-click connect');
  }
  assert.ok(integrations.get('gmail'));
});

test('integrations: every integration has a status label and setup steps', () => {
  for (const ig of integrations.list()) {
    assert.ok(['built-in', 'mcp', 'coming-soon'].includes(ig.status), ig.id);
    assert.equal(typeof integrations.statusLabel(ig.status), 'string');
    assert.ok(Array.isArray(ig.setup) && ig.setup.length > 0, ig.id);
  }
  assert.equal(integrations.statusLabel('built-in'), 'Works now');
  assert.equal(integrations.statusLabel('mcp'), 'Needs your MCP server');
});

// ---------- screen policy ----------
test('screen: sensitive windows are never listed or focused', () => {
  assert.equal(screen.isSensitiveWindow('1Password'), true);
  assert.equal(screen.isSensitiveWindow('My Bank - Chrome'), true);
  assert.equal(screen.isSensitiveWindow('DevDeck'), true);
  assert.equal(screen.isSensitiveWindow('Notepad'), false);
  assert.equal(screen.isSensitiveWindow('Calculator'), false);
});

test('screen: filterSources drops sensitive and empty windows, keeps the rest', () => {
  const out = screen.filterSources([
    { id: '1', name: 'Notepad', type: 'window' },
    { id: '2', name: '1Password', type: 'window' },
    { id: '3', name: '', type: 'window' },
    { id: '4', name: 'Screen 1', type: 'screen' }
  ]);
  assert.deepEqual(out.map((s) => s.name), ['Notepad', 'Screen 1']);
  assert.equal(out[0].type, 'window');
  assert.equal(out[1].type, 'screen');
});

test('screen: focus is only for windows of allowed apps', () => {
  const apps = ['notepad', 'calculator'];
  assert.equal(screen.focusTargetFor({ name: 'Notepad', type: 'window' }, apps).ok, true);
  assert.equal(screen.focusTargetFor({ name: 'Notepad', type: 'window' }, apps).app, 'notepad');
  assert.equal(screen.focusTargetFor({ name: 'Screen 1', type: 'screen' }, apps).ok, false);
  assert.equal(screen.focusTargetFor({ name: '1Password', type: 'window' }, apps).ok, false);
  assert.equal(screen.focusTargetFor({ name: 'Chrome', type: 'window' }, apps).ok, false);
  assert.equal(screen.focusTargetFor(null, apps).ok, false);
});

// ---------- policy: new actions are categorised, so approvals apply ----------
test('policy: v1.1 actions map to the right approval category', () => {
  assert.equal(policy.categoryForAction('folder-tree'), 'read');
  assert.equal(policy.categoryForAction('search-files'), 'read');
  assert.equal(policy.categoryForAction('git-log'), 'read');
  assert.equal(policy.categoryForAction('calculator'), 'read');
  assert.equal(policy.categoryForAction('screen-list'), 'read');
  assert.equal(policy.categoryForAction('memory-search'), 'read');
  assert.equal(policy.categoryForAction('append-file'), 'edit');
  assert.equal(policy.categoryForAction('rename-file'), 'edit');
  assert.equal(policy.categoryForAction('checkpoint-restore'), 'edit');
  assert.equal(policy.categoryForAction('web-fetch'), 'network');
  assert.equal(policy.categoryForAction('web-check'), 'network');
  assert.equal(policy.categoryForAction('focus-window'), 'appControl');
  assert.equal(policy.categoryForAction('open-app'), 'appControl');
});

// Extra v1.1 coverage (appended to keep the 70+ total honest).
// (Uses the test/assert/tools/router/integrations already required above.)

test('tools: byCategory and byRisk agree with the registry', () => {
  assert.ok(tools.byCategory('git').length === 9);
  assert.ok(tools.byCategory('files').length >= 14);
  assert.ok(tools.byRisk('high').length >= 5);
  assert.ok(tools.byRisk('low').length >= 20);
  for (const t of tools.byRisk('high')) assert.equal(t.requiresApproval, true);
});

test('tools: every bridge tool maps to a known main-process action', () => {
  const known = new Set(['list-files', 'folder-tree', 'search-files', 'search-content', 'read-file',
    'write-file', 'append-file', 'create-folder', 'delete-file', 'rename-file', 'copy-file',
    'move-file', 'file-info', 'create-note', 'git-status', 'git-log', 'git-diff', 'git-branch',
    'git-add', 'git-commit', 'git-branch-create', 'git-checkout', 'git-merge',
    'system-info', 'date-time', 'calculator', 'process-list', 'disk-usage', 'open-path',
    'open-app', 'screen-list', 'focus-window', 'run-command', 'web-fetch', 'web-check', 'web-fetch-text',
    'memory-search', 'notes-search', 'memory-add', 'checkpoint-list', 'checkpoint-restore',
    'github-list-repos', 'github-list-issues', 'github-list-prs', 'github-create-issue', 'github-comment-issue', 'github-pr-diff',
    'json-parse', 'json-query', 'yaml-parse', 'csv-analyze', 'image-info', 'hash-file',
    'base64-encode', 'base64-decode', 'url-encode', 'url-decode', 'uuid-generate', 'random-password',
    'process-kill', 'env-inspect', 'env-var-get', 'uptime', 'memory-usage', 'cpu-usage',
    'file-watch-info', 'clipboard-read', 'run-tests', 'diff-files', 'zip-create', 'apply-patch',
    'timer-set', 'list-timers', 'review-pr', 'read-log', 'search-code', 'preview-changes',
    'lint-run', 'api-request']);
  for (const t of tools.list()) {
    if (t.execution !== 'bridge') continue;
    const mapped = tools.mapToAction(t, {});
    assert.ok(mapped && known.has(mapped.action), t.id + ' maps to unknown action ' + (mapped && mapped.action));
  }
});

test('router: pickModel keeps the local model for private Ollama tasks', () => {
  assert.equal(router.pickModel('private', { provider: 'ollama', model: 'llama3.1' }), 'llama3.1');
  assert.equal(router.pickModel('code', { provider: 'openai', model: 'gpt-4o' }), 'gpt-4o');
  assert.equal(router.pickModel('standard', { provider: 'custom', model: 'my-model' }), 'my-model');
});

test('router: cheap mode with no key falls back to Demo only', () => {
  const r = router.pick({ text: 'hello', settings: { provider: 'demo', model: 'gpt-4o-mini', routerMode: 'cheap' } });
  assert.deepEqual(r.chain, ['demo']);
  assert.equal(r.primary, 'demo');
});

test('integrations: the roadmap item is labelled as not built', () => {
  const outlook = integrations.get('outlook');
  assert.ok(outlook);
  assert.equal(outlook.status, 'coming-soon');
  assert.ok(outlook.setup.join(' ').toLowerCase().includes('not built yet'));
});

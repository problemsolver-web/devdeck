// DevDeck developer workflows — src/dev-workflows.js (v1.5.0).
//
// Pure helpers for the Wave 1 workflows that need no new primitive:
// test generation (pick 2), lint/format detection (pick 5),
// commit-message drafting (pick 6), and multi-file change previews
// (pick 7). The tools themselves live in main.js (bridge cases) and
// src/tools.js (registry); this module is the part unit tests can
// reach without Electron.
//
// Honest limits, stated where they apply:
//  - detectTestStyle reads package.json scripts and file names
//    only; a project whose test script is a wrapper (e.g. a shell
//    script that runs jest) is reported as its literal command, not
//    guessed as jest.
//  - detectLinter reads config file NAMES (and pyproject.toml
//    content when given); a linter installed but never configured
//    is reported as "none" — DevDeck never invents or installs one.
//  - suggestCommitType cannot know whether a change is a feature
//    or a bug fix from paths alone: it returns 'feat' as the
//    documented default and says so in the reason, so the model
//    overrides it with 'fix' when the change fixes a bug.
//  - assemblePreview validates that each patch is a well-formed
//    unified diff; whether the patch's context matches the real
//    file is checked by the caller (main.js dry-runs it against
//    the file with data-tools.applySimplePatch) — this module
//    never touches the filesystem.
//  - assertionsWeakened counts assertion calls textually; it is a
//    tripwire against deleting assertions to force a green run,
//    not a proof that the tests are good.
//
// UMD: Node (require) and renderer (window.DevDeckWorkflows).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DevDeckWorkflows = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // --- Test style detection (pick 2) --------------------------------
  // packageJsonText: the project's package.json, or '' when absent.
  // fileNames: basenames/relative paths in the project (for pytest).
  // Returns { framework, testDir, command, notes }.
  function detectTestStyle(packageJsonText, fileNames) {
    var files = fileNames || [];
    var pkg = null;
    try { pkg = JSON.parse(String(packageJsonText || '')); } catch (_) { /* no package.json */ }
    var testDir = null;
    for (var i = 0; i < files.length; i++) {
      var m = files[i].match(/^(tests?|__tests__)\//);
      if (m) { testDir = m[1]; break; }
      if (files[i] === 'tests' || files[i] === 'test') { testDir = files[i]; break; }
    }
    if (pkg && pkg.scripts && pkg.scripts.test) {
      var cmd = String(pkg.scripts.test);
      if (/node\s+--test/.test(cmd)) return { framework: 'node:test', testDir: testDir || 'tests', command: cmd, notes: 'Node built-in test runner.' };
      if (/vitest/.test(cmd)) return { framework: 'vitest', testDir: testDir || 'tests', command: cmd, notes: 'Vitest.' };
      if (/jest/.test(cmd)) return { framework: 'jest', testDir: testDir || 'tests', command: cmd, notes: 'Jest.' };
      return { framework: 'custom', testDir: testDir, command: cmd, notes: 'Custom test script — run it exactly as written.' };
    }
    var hasPytest = files.some(function (f) { return /(^|\/)(test_[^/]*\.py|[^/]*_test\.py)$/.test(f) || f === 'pytest.ini' || f === 'pyproject.toml'; });
    if (hasPytest) return { framework: 'pytest', testDir: testDir || 'tests', command: 'python -m pytest -q', notes: 'pytest.' };
    return { framework: 'none', testDir: testDir, command: null, notes: 'No test script or pytest files found — say so, do not invent a runner.' };
  }

  // --- Linter detection + commands (pick 5) -------------------------
  // fileNames: entries in the project root. pyprojectText: the
  // contents of pyproject.toml when present, or ''.
  // Priority: ESLint > Ruff > flake8 > Prettier > Black > gofmt.
  // A project with both a linter and a formatter reports the
  // linter; the formatter is still reachable by naming it.
  var LINTERS = [
    { id: 'eslint', config: ['.eslintrc', '.eslintrc.js', '.eslintrc.json', '.eslintrc.cjs', 'eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs'], extensions: ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'], lint: ['.'], format: ['--fix', '.'] },
    { id: 'ruff', config: ['ruff.toml', '.ruff.toml'], extensions: ['.py'], lint: ['check', '.'], format: ['check', '--fix', '.'] },
    { id: 'flake8', config: ['.flake8', 'setup.cfg', 'tox.ini'], extensions: ['.py'], lint: ['.'], format: null },
    { id: 'prettier', config: ['.prettierrc', '.prettierrc.js', '.prettierrc.json', 'prettier.config.js'], extensions: ['.js', '.jsx', '.ts', '.tsx', '.json', '.md', '.css', '.html'], lint: ['--check', '.'], format: ['--write', '.'] },
    { id: 'black', config: [], extensions: ['.py'], lint: ['--check', '.'], format: ['.'] },
    { id: 'gofmt', config: ['go.mod'], extensions: ['.go'], lint: ['-l', '.'], format: ['-w', '.'] }
  ];

  function detectLinter(fileNames, pyprojectText) {
    var names = fileNames || [];
    var py = String(pyprojectText || '');
    function has(list) {
      return list.some(function (c) { return names.indexOf(c) >= 0; });
    }
    for (var i = 0; i < LINTERS.length; i++) {
      var l = LINTERS[i];
      if (l.id === 'ruff' && py.indexOf('[tool.ruff]') >= 0) return { linter: 'ruff', config: 'pyproject.toml [tool.ruff]', extensions: l.extensions };
      if (l.id === 'black' && py.indexOf('[tool.black]') >= 0) return { linter: 'black', config: 'pyproject.toml [tool.black]', extensions: l.extensions };
      if (l.id === 'gofmt' && (has(l.config) || names.some(function (n) { return /\.go$/.test(n); }))) return { linter: 'gofmt', config: has(l.config) ? 'go.mod' : '*.go files', extensions: l.extensions };
      if (l.config.length && has(l.config)) {
        var found = l.config.filter(function (c) { return names.indexOf(c) >= 0; })[0];
        return { linter: l.id, config: found, extensions: l.extensions };
      }
    }
    return null;
  }

  // The exact allowlisted command for a linter + mode. mode is
  // 'lint' or 'format'. Returns { binary, args } or { error }.
  // flake8 has no format mode: it is a linter only, and the error
  // says so instead of pretending.
  function lintCommand(linterId, mode, dir) {
    var l = null;
    LINTERS.forEach(function (x) { if (x.id === linterId) l = x; });
    if (!l) return { error: 'Unknown linter "' + linterId + '". DevDeck runs only ESLint, Prettier, Ruff, Black, flake8, or gofmt.' };
    if (mode !== 'lint' && mode !== 'format') return { error: 'lint-run mode must be "lint" or "format".' };
    var args = mode === 'lint' ? l.lint : l.format;
    if (!args) return { error: linterId + ' is a linter only — it has no format mode. Use it with mode "lint".' };
    var d = String(dir || '.');
    return { binary: linterId, args: args.map(function (a) { return a === '.' ? d : a; }) };
  }

  function linterExtensions(linterId) {
    var l = null;
    LINTERS.forEach(function (x) { if (x.id === linterId) l = x; });
    return l ? l.extensions.slice() : [];
  }

  // --- Commit-message drafting (pick 6) -----------------------------
  // scope: the most common parent directory of the changed files
  // ('' when the files share no folder). type: 'test' when every
  // changed file is a test, 'docs' when every changed file is
  // documentation, 'chore' for a version/config-only change, else
  // 'feat' as the documented default — the model overrides with
  // 'fix'/'refactor' when the change is one.
  var COMMIT_TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'test', 'chore'];

  function suggestCommitScope(changedFiles) {
    var counts = new Map();
    (changedFiles || []).forEach(function (f) {
      var parts = String(f).split('/');
      var dir = parts.length > 1 ? parts[parts.length - 2] : '';
      if (dir) counts.set(dir, (counts.get(dir) || 0) + 1);
    });
    var best = '';
    var bestN = 0;
    counts.forEach(function (n, d) { if (n > bestN) { bestN = n; best = d; } });
    return best;
  }

  function suggestCommitType(changedFiles) {
    var files = changedFiles || [];
    if (!files.length) return { type: 'feat', reason: 'no files listed — default feat' };
    var isTest = function (f) { return /(^|\/)tests?\//.test(f) || /\.test\.(js|ts|py)$/.test(f) || /_test\.(py|go)$/.test(f); };
    var isDoc = function (f) { return /\.md$/.test(f) || /(^|\/)docs?\//.test(f); };
    if (files.every(isTest)) return { type: 'test', reason: 'every changed file is a test' };
    if (files.every(isDoc)) return { type: 'docs', reason: 'every changed file is documentation' };
    if (files.length === 1 && /^(package\.json|package-lock\.json|pyproject\.toml|requirements\.txt)$/.test(files[0])) return { type: 'chore', reason: 'version/config-only change' };
    return { type: 'feat', reason: 'default — change the type to fix when the change fixes a bug, or refactor when it restructures code' };
  }

  // Validate + format a conventional-commit message. The subject
  // must be ≤100 chars; anything longer is an error, not a silent
  // truncation — the model shortens it. Returns { subject, body }.
  function formatCommitMessage(opts) {
    var o = opts || {};
    var type = String(o.type || '').toLowerCase();
    if (COMMIT_TYPES.indexOf(type) < 0) return { ok: false, error: 'Commit type must be one of: ' + COMMIT_TYPES.join(', ') + ' — got "' + type + '".' };
    var scope = String(o.scope || '').trim();
    if (scope && !/^[a-z0-9][a-z0-9-]*$/.test(scope)) return { ok: false, error: 'Commit scope must be lowercase letters, digits and hyphens — got "' + scope + '".' };
    var summary = String(o.summary || '').trim();
    if (!summary) return { ok: false, error: 'A commit needs a summary.' };
    if (/^[A-Z]/.test(summary)) summary = summary[0].toLowerCase() + summary.slice(1);
    summary = summary.replace(/\.+$/, '');
    var subject = type + (scope ? '(' + scope + ')' : '') + ': ' + summary;
    if (subject.length > 100) return { ok: false, error: 'Commit subject is ' + subject.length + ' chars (max 100) — shorten the summary.' };
    var body = String(o.body || '').trim();
    if (body.length > 400) return { ok: false, error: 'Commit body is over 400 chars — keep it short.' };
    return { ok: true, subject: subject, body: body };
  }

  // --- Multi-file change preview (pick 7) ---------------------------
  // Validate a change set: each entry is { path, patch } with a
  // unified diff. Returns per-file validity, added/removed counts,
  // and the combined preview text. Applies nothing; whether the
  // patch's context matches the real file is checked by the caller.
  function assemblePreview(changes) {
    var files = (changes || []).map(function (c) {
      var p = String((c && c.patch) || '');
      var entry = { path: String((c && c.path) || ''), patch: p, valid: true, error: null, added: 0, removed: 0, hunks: 0 };
      if (!entry.path) { entry.valid = false; entry.error = 'A change needs a file path.'; return entry; }
      if (!p) { entry.valid = false; entry.error = 'No patch text for ' + entry.path + '.'; return entry; }
      if (p.indexOf('@@') < 0) { entry.valid = false; entry.error = 'That does not look like a unified diff for ' + entry.path + ' (no @@ hunks found).'; return entry; }
      var inHunk = false;
      p.split(/\r?\n/).forEach(function (line) {
        if (line.indexOf('@@') === 0) { entry.hunks++; inHunk = true; }
        else if (inHunk && line[0] === '+') entry.added++;
        else if (inHunk && line[0] === '-') entry.removed++;
      });
      if (!entry.hunks) { entry.valid = false; entry.error = 'No @@ hunks found in the patch for ' + entry.path + '.'; }
      return entry;
    });
    var combined = files.map(function (f) {
      return '--- ' + f.path + ' (' + (f.valid ? '+' + f.added + ' / -' + f.removed : 'INVALID: ' + f.error) + ')\n' + f.patch;
    }).join('\n');
    return { files: files, valid: files.length > 0 && files.every(function (f) { return f.valid; }), combined: combined };
  }

  // --- Test-generation guard (pick 2) -------------------------------
  // Counts assertion calls in test text. The run-until-green loop
  // refuses a patch that lowers the count: a test that passes
  // because its assertions were deleted is not a green run.
  // Returns { weakened, before, after }.
  function countAssertions(text) {
    var s = String(text || '');
    var m = s.match(/\bassert\s*\(|\bassert\.[a-zA-Z]+\s*\(|\bexpect\s*\(|\.\s*(toBe|toEqual|toMatch|toContain|toThrow|toBeTruthy|toBeFalsy|equal|deepEqual|ok|match|throws|doesNotThrow)\s*\(/g);
    return m ? m.length : 0;
  }
  function assertionsWeakened(before, after) {
    var b = countAssertions(before);
    var a = countAssertions(after);
    return { weakened: a < b, before: b, after: a };
  }

  return {
    detectTestStyle: detectTestStyle,
    detectLinter: detectLinter,
    lintCommand: lintCommand,
    linterExtensions: linterExtensions,
    COMMIT_TYPES: COMMIT_TYPES,
    suggestCommitScope: suggestCommitScope,
    suggestCommitType: suggestCommitType,
    formatCommitMessage: formatCommitMessage,
    assemblePreview: assemblePreview,
    countAssertions: countAssertions,
    assertionsWeakened: assertionsWeakened
  };
});

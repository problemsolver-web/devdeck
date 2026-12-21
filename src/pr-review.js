// DevDeck PR review — src/pr-review.js (v1.5.0).
//
// Pick 1 of the developer-features pack: PR code review. The model
// does the reviewing; this module assembles the material it reviews
// and checks the findings it returns. It never posts anything and
// never approves or merges a PR — posting uses the existing
// `github-comment-issue` tool, which always asks for approval with
// the exact comment text shown first.
//
//   parseDiff(diff) — unified diff -> { files, stats }. Each file
//     carries its hunks with old/new line numbers, so a finding can
//     cite file + line and be checked against the diff.
//   validateFindings(findings, parsed) — a finding is valid only if
//     its severity is blocking | should-fix | nit AND it cites a
//     line the PR actually added. Anything else is reported invalid
//     with the reason, never silently dropped or upgraded.
//   assembleReview(githubClient, owner, repo, number) — fetches the
//     PR diff through the real GitHub client (src/github.js) and
//     returns the review scaffold. Read-only; the client records no
//     POST, which the tests assert against a stub server.
//
// UMD: Node (require) and renderer (window.DevDeckPrReview).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DevDeckPrReview = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SEVERITIES = ['blocking', 'should-fix', 'nit'];

  // Parse a unified diff into per-file hunks with line numbers.
  // Returns { files: [{ path, hunks, added, removed, addedLines }],
  // stats: { files, added, removed } }. A diff over 200 KB is refused
  // with an error — the GitHub client already slices at 200 KB, so
  // this is a second guard, not the first.
  function parseDiff(diffText) {
    var diff = String(diffText || '');
    if (diff.length > 200000) return { ok: false, error: 'Diff is over 200 KB — DevDeck does not review diffs that large.' };
    var lines = diff.split(/\r?\n/);
    var files = [];
    var cur = null;
    var hunk = null;
    var oldLine = 0;
    var newLine = 0;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var m;
      if (line.indexOf('diff --git ') === 0) {
        // New file section; the +++ line below names it. Keep the
        // b/ path as a fallback if +++ never arrives.
        m = line.match(/^diff --git a\/(.*?) b\/(.*?)$/);
        cur = { path: m ? m[2] : '(unknown)', hunks: [], added: 0, removed: 0, addedLines: [] };
        files.push(cur);
        hunk = null;
        continue;
      }
      if (line.indexOf('+++ ') === 0 && cur && !hunk) {
        var p = line.slice(4).trim();
        if (p !== '/dev/null') cur.path = p.replace(/^b\//, '');
        continue;
      }
      if (line.indexOf('--- ') === 0 && !hunk) continue;
      m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      if (m) {
        if (!cur) { cur = { path: '(unknown)', hunks: [], added: 0, removed: 0, addedLines: [] }; files.push(cur); }
        oldLine = parseInt(m[1], 10);
        newLine = parseInt(m[3], 10);
        hunk = { oldStart: oldLine, oldLines: m[2] == null ? 1 : parseInt(m[2], 10), newStart: newLine, newLines: m[4] == null ? 1 : parseInt(m[4], 10), lines: [] };
        cur.hunks.push(hunk);
        continue;
      }
      if (!cur || !hunk) continue;
      var c = line[0];
      if (c === ' ') {
        hunk.lines.push({ type: 'context', oldLine: oldLine, newLine: newLine, text: line.slice(1) });
        oldLine++; newLine++;
      } else if (c === '-') {
        hunk.lines.push({ type: 'del', oldLine: oldLine, newLine: null, text: line.slice(1) });
        cur.removed++; oldLine++;
      } else if (c === '+') {
        hunk.lines.push({ type: 'add', oldLine: null, newLine: newLine, text: line.slice(1) });
        cur.added++; cur.addedLines.push(newLine); newLine++;
      }
      // '\ No newline at end of file' and anything else: ignored.
    }
    var added = 0;
    var removed = 0;
    files.forEach(function (f) { added += f.added; removed += f.removed; });
    return { ok: true, files: files, stats: { files: files.length, added: added, removed: removed } };
  }

  // Check a model's findings against the parsed diff. A finding is
  // { severity, file, line, message }. Valid only when the severity
  // is one of the three levels and the cited line is a line the PR
  // added in that file — a finding about untouched code is invalid
  // (the reviewer cannot see that line in the diff). Returns the
  // valid findings grouped by severity and the invalid ones with
  // their reasons, so the caller can show both, not hide either.
  function validateFindings(findings, parsed) {
    var byFile = new Map();
    ((parsed && parsed.files) || []).forEach(function (f) { byFile.set(f.path, f); });
    var valid = [];
    var invalid = [];
    (findings || []).forEach(function (f) {
      var sev = String((f && f.severity) || '').toLowerCase();
      var file = String((f && f.file) || '');
      var line = Number(f && f.line);
      var msg = String((f && f.message) || '').trim();
      if (SEVERITIES.indexOf(sev) < 0) { invalid.push({ finding: f, reason: 'severity must be blocking, should-fix, or nit — got "' + sev + '"' }); return; }
      if (!msg) { invalid.push({ finding: f, reason: 'finding has no message' }); return; }
      var pf = byFile.get(file);
      if (!pf) { invalid.push({ finding: f, reason: 'file "' + file + '" is not in this PR diff' }); return; }
      if (!isFinite(line) || pf.addedLines.indexOf(line) < 0) { invalid.push({ finding: f, reason: 'line ' + line + ' is not a line this PR added in ' + file }); return; }
      valid.push({ severity: sev, file: file, line: line, message: msg });
    });
    var grouped = { blocking: [], 'should-fix': [], nit: [] };
    valid.forEach(function (f) { grouped[f.severity].push(f); });
    return { valid: valid, invalid: invalid, grouped: grouped };
  }

  // Fetch a PR's diff and parse it. `client` is a src/github.js
  // client (or a stub with getPRDiff). Read-only by construction:
  // getPRDiff is a GET.
  function assembleReview(client, owner, repo, number) {
    return client.getPRDiff(owner, repo, number).then(function (pr) {
      var parsed = parseDiff(pr.diff);
      if (!parsed.ok) throw new Error(parsed.error);
      return {
        owner: pr.owner, repo: pr.repo, number: pr.number,
        files: parsed.files, stats: parsed.stats, diffBytes: String(pr.diff || '').length
      };
    });
  }

  return {
    SEVERITIES: SEVERITIES,
    parseDiff: parseDiff,
    validateFindings: validateFindings,
    assembleReview: assembleReview
  };
});

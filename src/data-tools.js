// DevDeck data tools — src/data-tools.js (v1.2.0).
//
// Pure helpers for the 1.2.0 data tools. No Electron, no fs, no
// network: main.js does the file/network work and calls these for
// the parsing. Unit-tested in tests/v1.2.test.js.
//
// Honest limits, stated where they apply:
//  - yamlParse is a TINY parser: flat `key: value` maps, nested
//    maps by indentation, and `- item` lists. It is not a YAML
//    spec implementation — anchors, multi-line blocks, and quoted
//    edge cases are not supported and return an error naming the
//    line, instead of silently mis-parsing.
//  - stripHtml removes tags with a regex: fine for extracting
//    readable text from a fetched page, not a sanitiser.
//  - applySimplePatch handles single-file unified diffs with
//    @@ hunks of context/added/removed lines. Diffs it cannot
//    apply fail with a plain error; nothing is half-applied
//    (the caller checkpoints first).
//  - imageInfo reads PNG/JPEG header bytes only; it does not
//    decode image data.
//  - matchRegexLines matches one line at a time and skips lines
//    over 10,000 chars, so a pathological pattern cannot hang on
//    a single giant line; it does not prove a pattern is safe.
//  - extractFileRefs finds file:line references textually; a
//    reference it returns may name a file that does not exist.
//
// UMD: Node (require) and renderer (window.DevDeckDataTools).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DevDeckDataTools = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // --- HTML -> text -------------------------------------------------
  function stripHtml(html) {
    var s = String(html || '');
    s = s.replace(/<script[\s\S]*?(<\/script>|$)/gi, ' ');
    s = s.replace(/<style[\s\S]*?(<\/style>|$)/gi, ' ');
    s = s.replace(/<(br|p|div|h[1-6]|li|tr)[^>]*>/gi, '\n');
    s = s.replace(/<[^>]+>/g, ' ');
    s = s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');
    return s.split(/\r?\n/).map(function (l) { return l.replace(/[ \t]+/g, ' ').trim(); }).filter(Boolean).join('\n');
  }

  // --- JSON query (dot path) ----------------------------------------
  function jsonQuery(value, dotPath) {
    var parts = String(dotPath || '').split('.').filter(Boolean);
    if (!parts.length) return { ok: false, error: 'Give a dot path, e.g. "user.name".' };
    var cur = value;
    for (var i = 0; i < parts.length; i++) {
      if (cur == null || typeof cur !== 'object') return { ok: false, error: 'No value at "' + parts.slice(0, i + 1).join('.') + '".' };
      if (!Object.prototype.hasOwnProperty.call(cur, parts[i])) return { ok: false, error: 'No key "' + parts[i] + '" at "' + parts.slice(0, i).join('.') + '".' };
      cur = cur[parts[i]];
    }
    return { ok: true, value: cur };
  }

  // --- Tiny YAML parser ---------------------------------------------
  function parseScalar(raw) {
    var s = String(raw).trim();
    if (s === '' || s === '~' || s.toLowerCase() === 'null') return null;
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (/^-?\d+$/.test(s)) return parseInt(s, 10);
    if (/^-?\d*\.\d+$/.test(s)) return parseFloat(s);
    if ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'")) return s.slice(1, -1);
    return s;
  }

  function yamlParse(text) {
    var lines = String(text || '').split(/\r?\n/);
    var root = {};
    var stack = [{ indent: -1, obj: root }];
    function current(indent) {
      while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
      return stack[stack.length - 1].obj;
    }
    for (var ln = 0; ln < lines.length; ln++) {
      var raw = lines[ln];
      if (!raw.trim() || raw.trim().startsWith('#')) continue;
      var indent = raw.match(/^ */)[0].length;
      if (/\t/.test(raw.slice(0, indent + 1))) return { ok: false, error: 'YAML line ' + (ln + 1) + ': tabs are not allowed for indentation.' };
      var content = raw.trim();
      if (content.startsWith('- ')) {
        var parent = current(indent);
        if (!Array.isArray(parent)) return { ok: false, error: 'YAML line ' + (ln + 1) + ': list item without a list key above it.' };
        parent.push(parseScalar(content.slice(2)));
        continue;
      }
      var m = content.match(/^([^:#][^:]*):\s*(.*)$/);
      if (!m) return { ok: false, error: 'YAML line ' + (ln + 1) + ': DevDeck\'s tiny parser only supports "key: value" and "- item" lines.' };
      var key = m[1].trim();
      var rest = m[2].trim();
      if (rest.startsWith('&') || rest.startsWith('*') || rest === '|' || rest === '>') {
        return { ok: false, error: 'YAML line ' + (ln + 1) + ': anchors, aliases and block scalars are not supported by DevDeck\'s tiny parser.' };
      }
      var holder = current(indent);
      if (Object.prototype.hasOwnProperty.call(holder, key)) {
        return { ok: false, error: 'YAML duplicate key "' + key + '" — refusing to guess which value wins.' };
      }
      if (rest === '') {
        // Peek: list or nested map?
        var next = null;
        for (var j = ln + 1; j < lines.length; j++) {
          if (!lines[j].trim() || lines[j].trim().startsWith('#')) continue;
          next = lines[j]; break;
        }
        var child = (next && next.trim().startsWith('- ')) ? [] : {};
        Object.defineProperty(holder, key, { value: child, enumerable: true, writable: true, configurable: true });
        stack.push({ indent: indent, obj: child });
      } else {
        Object.defineProperty(holder, key, { value: parseScalar(rest), enumerable: true, writable: true, configurable: true });
      }
    }
    return { ok: true, value: root };
  }

  // --- CSV analyse ----------------------------------------------------
  function splitCsvLine(line) {
    var out = [];
    var cur = '';
    var quoted = false;
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (quoted) {
        if (c === '"') {
          if (line[i + 1] === '"') { cur += '"'; i++; } else quoted = false;
        } else cur += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out.map(function (s) { return s.trim(); });
  }

  function csvAnalyze(text) {
    var lines = String(text || '').split(/\r?\n/).filter(function (l) { return l.trim() !== ''; });
    if (lines.length < 2) return { ok: false, error: 'CSV needs a header row and at least one data row.' };
    var headers = splitCsvLine(lines[0]);
    var rows = lines.slice(1).map(splitCsvLine);
    var columns = headers.map(function (h, ci) {
      // Only numeric if EVERY non-empty cell parses as a number.
      var cells = rows.map(function (r) { return r[ci] == null ? '' : String(r[ci]); }).filter(function (s) { return s !== ''; });
      var allNumeric = cells.length > 0 && cells.every(function (s) { return s !== '' && isFinite(Number(s)); });
      if (!allNumeric) return { name: h, numeric: false };
      var values = cells.map(Number);
      var sum = values.reduce(function (a, b) { return a + b; }, 0);
      return { name: h, numeric: true, count: values.length, min: Math.min.apply(null, values), max: Math.max.apply(null, values), mean: Math.round((sum / values.length) * 1000) / 1000 };
    });
    return { ok: true, rows: rows.length, cols: headers.length, headers: headers, columns: columns };
  }

  // --- Image info (PNG/JPEG header bytes only) ------------------------
  function imageInfo(buf) {
    var b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
    if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) {
      return { ok: true, format: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20), bytes: b.length };
    }
    if (b.length >= 4 && b[0] === 0xFF && b[1] === 0xD8) {
      var i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xFF) { i++; continue; }
        var marker = b[i + 1];
        if (marker === 0xD8 || marker === 0xD9 || (marker >= 0xD0 && marker <= 0xD7)) { i += 2; continue; }
        var len = b.readUInt16BE(i + 2);
        if (marker === 0xC0 || marker === 0xC2) {
          return { ok: true, format: 'jpeg', width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5), bytes: b.length };
        }
        i += 2 + len;
      }
      return { ok: false, error: 'JPEG header found but no SOF frame was reached.' };
    }
    if (b.length >= 12 && b.slice(8, 12).toString('ascii') === 'WEBP') {
      return { ok: true, format: 'webp', width: null, height: null, bytes: b.length, note: 'WebP dimensions are not decoded — format detected from header only.' };
    }
    return { ok: false, error: 'Not a PNG or JPEG file (header bytes did not match).' };
  }

  // --- Line diff ------------------------------------------------------
  function diffLines(a, b) {
    function splitLines(s) {
      var lines = String(s == null ? '' : s).split(/\r?\n/);
      // A trailing newline is not an extra empty line.
      if (lines.length && lines[lines.length - 1] === '') lines.pop();
      return lines;
    }
    var la = splitLines(a);
    var lb = splitLines(b);
    var setB = new Map();
    lb.forEach(function (l) { setB.set(l, (setB.get(l) || 0) + 1); });
    var setA = new Map();
    la.forEach(function (l) { setA.set(l, (setA.get(l) || 0) + 1); });
    var added = [];
    var removed = [];
    lb.forEach(function (l) { if (!(setA.get(l) > 0)) added.push(l); else setA.set(l, setA.get(l) - 1); });
    la.forEach(function (l) { if (!(setB.get(l) > 0)) removed.push(l); else setB.set(l, setB.get(l) - 1); });
    return { added: added, removed: removed, addedCount: added.length, removedCount: removed.length, same: la.length - removed.length };
  }

  // --- Minimal unified-diff applier -----------------------------------
  // Applies a single-file unified diff (---/+++/@@ hunks) to text.
  // Returns { ok, content } or { ok:false, error }. Never half-applies:
  // a hunk that does not match fails the whole patch.
  function applySimplePatch(original, patchText) {
    var lines = original ? String(original).split(/\r?\n/) : [];
    var patch = String(patchText || '').split(/\r?\n/);
    // A trailing newline is not an extra patch line: the '' after
    // the final newline would otherwise become a phantom context
    // line that only matches when the hunk ends at end-of-file.
    // (A real empty context line in a diff is ' ', not ''.)
    if (patch.length && patch[patch.length - 1] === '') patch.pop();
    var hunks = [];
    var cur = null;
    for (var i = 0; i < patch.length; i++) {
      var line = patch[i];
      if (line.startsWith('@@')) {
        var m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
        if (!m) return { ok: false, error: 'Cannot parse hunk header: "' + line + '". DevDeck only applies simple unified diffs.' };
        cur = { start: parseInt(m[1], 10), ops: [] };
        hunks.push(cur);
        continue;
      }
      if (!cur && (line.startsWith('---') || line.startsWith('+++') || line.startsWith('diff ') || line.startsWith('index '))) continue;
      if (!cur) {
        if (!line.trim()) continue;
        return { ok: false, error: 'Patch has content outside a @@ hunk. DevDeck only applies simple unified diffs.' };
      }
      if (line.startsWith(' ') || line.startsWith('-') || line.startsWith('+')) cur.ops.push(line);
      else if (line === '\\ No newline at end of file') { /* ignore */ }
      else if (!line.trim()) cur.ops.push(' ');
      else return { ok: false, error: 'Unsupported patch line: "' + line.slice(0, 60) + '".' };
    }
    if (!hunks.length) return { ok: false, error: 'No @@ hunks found in the patch.' };
    // Apply bottom-up so earlier line numbers stay valid.
    hunks.sort(function (x, y) { return y.start - x.start; });
    for (var h = 0; h < hunks.length; h++) {
      var hunk = hunks[h];
      var idx = Math.max(0, hunk.start - 1); // -0,0 is a new file: insert at 0
      var out = [];
      var consumed = 0;
      for (var k = 0; k < hunk.ops.length; k++) {
        var op = hunk.ops[k];
        var text = op.slice(1);
        if (op[0] === ' ') {
          if (lines[idx + consumed] !== text) return { ok: false, error: 'Patch context does not match at line ' + (idx + consumed + 1) + ': expected "' + text.slice(0, 60) + '".' };
          out.push(text); consumed++;
        } else if (op[0] === '-') {
          if (lines[idx + consumed] !== text) return { ok: false, error: 'Patch removal does not match at line ' + (idx + consumed + 1) + ': expected "' + text.slice(0, 60) + '".' };
          consumed++;
        } else if (op[0] === '+') {
          out.push(text);
        }
      }
      lines.splice(idx, consumed, ...out);
    }
    return { ok: true, content: lines.join('\n') };
  }

  // --- Log tail + stack-trace references (v1.5.0, pick 3) ----------
  // tailLines returns the last N lines with their 1-based line
  // numbers. extractFileRefs pulls file:line references out of a
  // stack trace or log text (deduped, capped at 50) — the fix loop
  // reads those files next. Both are pure text functions; main.js
  // does the file read and the injection scan.
  function tailLines(text, n) {
    var lines = String(text == null ? '' : text).split(/\r?\n/);
    // A trailing newline is not an extra empty line.
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    var count = Math.min(1000, Math.max(1, Math.floor(Number(n) || 100)));
    var start = Math.max(0, lines.length - count);
    var out = [];
    for (var i = start; i < lines.length; i++) out.push({ line: i + 1, text: lines[i] });
    return { lines: out, totalLines: lines.length, returned: out.length };
  }

  function extractFileRefs(text) {
    var s = String(text || '');
    var refs = [];
    var seen = {};
    // file.js:12, file.py:12:3, C:\path\file.js:12, /abs/path/file.ts:4:10
    // Windows paths need the drive-letter colon and ~ (8.3 short
    // names like RUNNER~1) inside the file part — without them a
    // stack trace from C:\Users\RUNNER~1\... matched only from the
    // "1" onward (found by the first Windows release-workflow run).
    var re = /((?:[A-Za-z]:)?[A-Za-z0-9_.\/\\~\-]+\.(?:js|jsx|ts|tsx|mjs|cjs|py|java|rb|go|rs|cs|php|lua))(?:\:(\d+))?(?:\:(\d+))?/g;
    var m;
    while ((m = re.exec(s)) !== null) {
      var file = m[1];
      var line = m[2] ? parseInt(m[2], 10) : null;
      var col = m[3] ? parseInt(m[3], 10) : null;
      var key = file + ':' + line + ':' + col;
      if (seen[key]) continue;
      seen[key] = true;
      refs.push({ file: file, line: line, column: col });
      if (refs.length >= 50) break;
    }
    return refs;
  }

  // --- Regex code matching (v1.5.0, pick 12) ------------------------
  // matchRegexLines runs a compiled RegExp over text, one line at a
  // time, and returns each matching line with ±context lines and
  // 1-based line numbers. Lines over 10,000 chars are skipped, not
  // matched: a pathological pattern on one giant line is the way a
  // regex search hangs, and the skip is reported, not hidden
  // (shortcut: per-line matching bounds the damage, it does not
  // prove a pattern is safe — upgrade to a worker with a hard
  // timeout if a hang is ever observed). The caller owns the
  // per-file deadline across a whole search.
  function matchRegexLines(content, regex, context) {
    var ctx = context == null || isNaN(Number(context)) ? 3 : Math.min(10, Math.max(0, Math.floor(Number(context))));
    var lines = String(content == null ? '' : content).split(/\r?\n/);
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    var matches = [];
    var skippedLongLines = 0;
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].length > 10000) { skippedLongLines++; continue; }
      // Reset lastIndex: a /g regex would otherwise carry state
      // across lines and miss matches.
      regex.lastIndex = 0;
      if (!regex.test(lines[i])) continue;
      var before = [];
      var after = [];
      for (var b = Math.max(0, i - ctx); b < i; b++) before.push({ line: b + 1, text: lines[b] });
      for (var a = i + 1; a <= Math.min(lines.length - 1, i + ctx); a++) after.push({ line: a + 1, text: lines[a] });
      matches.push({ line: i + 1, text: lines[i], contextBefore: before, contextAfter: after });
    }
    return { matches: matches, skippedLongLines: skippedLongLines };
  }

  return {
    stripHtml: stripHtml,
    jsonQuery: jsonQuery,
    yamlParse: yamlParse,
    csvAnalyze: csvAnalyze,
    imageInfo: imageInfo,
    diffLines: diffLines,
    applySimplePatch: applySimplePatch,
    tailLines: tailLines,
    extractFileRefs: extractFileRefs,
    matchRegexLines: matchRegexLines
  };
});

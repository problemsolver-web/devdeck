// DevDeck rivals harness — task loaders (benchmarks/rivals/lib/loaders.js).
//
// Each loader returns { status: 'ready'|'blocked', tasks, reason }.
// A blocked loader is a FACT about this machine, not a zero score:
// the runner records it and exits without scoring anything.
//
//   fixtures — always ready. Hand-written tasks in
//              benchmarks/rivals/tasks/fixtures.json. Used by
//              --dry-run and by the test suite. They are NOT a
//              benchmark; they validate harness plumbing only.
//   bfcl     — official BFCL v4 data. Needs the gorilla-llm/BFCL repo
//              (BFCL_DATA_DIR, or ./bfcl-data in the project) or the
//              bfcl-eval package's downloaded data. BFCL v4: 4,696 cases
//              bundled (20 BFCL_v4_*.json files + possible_answer/
//              ground truth). Supported by harness 0.2.0: 4,676 —
//              multi-turn (800, real loop + official Python simulator),
//              memory (155, prerequisite conversation seeded),
//              web_search (100, ground-truth answers + live search
//              backend, best-effort). Skipped, never failed:
//              live_relevance (16, no bundled ground truth — the
//              official `bfcl evaluate` grades it) and 4
//              live_irrelevance rows with no function list at all.
//   gaia     — GAIA validation set (165 questions, HAL). Needs the
//              gated Hugging Face dataset (GAIA_DATA_DIR, or the
//              huggingface cache). Gated: needs HF_TOKEN + accepted terms.
//   tau      — tau2-bench airline + retail. Needs the sierra-research/
//              tau2-bench checkout (TAU2_DIR) — it is not on PyPI.
//   aider    — Aider polyglot exercises (225 Exercism tasks). Needs the
//              aider-chat benchmark data (AIDER_BENCH_DIR), fetched by
//              `aider --benchmark` / the aider repo's benchmark scripts.
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');

function loadFixtures() {
  const file = path.join(ROOT, 'benchmarks', 'rivals', 'tasks', 'fixtures.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { status: 'ready', tasks: data.tasks, reason: data.tasks.length + ' fixture tasks (harness plumbing only — not a benchmark)' };
}

function findBfclDataDir() {
  const { execFileSync } = require('child_process');
  const tried = [];
  const candidates = [
    process.env.BFCL_DATA_DIR,
    path.join(ROOT, 'bfcl-data'),
    path.join(process.env.HOME || '', '.cache', 'bfcl'),
    path.join(process.env.HOME || '', 'workspace', '.bench-venv', 'lib', 'python3.12', 'site-packages', 'bfcl_eval', 'data')
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'BFCL_v4_simple_python.json'))) return { dir, via: 'directory ' + dir };
  }
  // Last resort: ask any python3 with bfcl_eval installed where its
  // data lives. The bfcl-eval PyPI package BUNDLES the v4 data.
  try {
    const out = execFileSync('python3', ['-c', 'import bfcl_eval, os; print(os.path.join(os.path.dirname(bfcl_eval.__file__), "data"))'], { encoding: 'utf8', timeout: 30000 }).trim();
    if (out && fs.existsSync(path.join(out, 'BFCL_v4_simple_python.json'))) return { dir: out, via: 'installed bfcl_eval package (' + out + ')' };
    tried.push('python3 bfcl_eval lookup: ' + (out || 'not installed'));
  } catch (err) {
    tried.push('python3 bfcl_eval lookup failed: ' + (err && err.message ? err.message : err));
  }
  return { dir: null, via: null, tried };
}

// ---------------------------------------------------------------------------
// BFCL parameter conversion (Python-ish types -> JSON Schema).
//
// BFCL's function docs use Python type names and nest freely: dicts with
// properties (647 nested in the bundle), arrays with typed items
// (1,055), enums (5,674), defaults (13,639). The raw names are NOT valid
// JSON Schema: float (1,627), tuple (66), any (196), HashMap, String,
// ArrayList, long, Array, double, Boolean, and one empty type. Sending
// them to a model verbatim is a conversion bug that costs accuracy —
// this converter maps every observed name and recurses, so the schema
// the model sees is faithful to the function doc.
// ---------------------------------------------------------------------------

const BFCL_TYPE_MAP = {
  string: 'string', String: 'string',
  integer: 'integer', int: 'integer', long: 'integer',
  float: 'number', double: 'number', number: 'number',
  boolean: 'boolean', bool: 'boolean', Boolean: 'boolean',
  dict: 'object', object: 'object', HashMap: 'object',
  array: 'array', list: 'array', Array: 'array', ArrayList: 'array', tuple: 'array'
};

function convertBfclParam(def) {
  const d = def || {};
  const out = {};
  const mapped = BFCL_TYPE_MAP[d.type];
  if (mapped) out.type = mapped;
  // 'any', unknown, or missing type: omit `type` (accept anything)
  // rather than sending an invalid JSON Schema type to the model.
  if (d.description != null) out.description = String(d.description);
  if (Array.isArray(d.enum)) out.enum = d.enum.slice();
  if (d.default !== undefined) out.default = d.default;
  if (d.format != null) out.format = String(d.format);
  if (out.type === 'object' && d.properties && typeof d.properties === 'object') {
    out.properties = {};
    for (const [name, sub] of Object.entries(d.properties)) {
      out.properties[name] = convertBfclParam(sub);
    }
    if (Array.isArray(d.required)) out.required = d.required.slice();
  }
  if (out.type === 'array' && d.items && typeof d.items === 'object' && !Array.isArray(d.items)) {
    out.items = convertBfclParam(d.items);
  }
  return out;
}

// BFCL's parameter block: { type: 'dict', properties: {...}, required: [...] }.
function bfclParamsToJsonSchema(params) {
  const out = { type: 'object', properties: {}, required: Array.isArray(params && params.required) ? params.required.slice() : [] };
  for (const [name, def] of Object.entries((params && params.properties) || {})) {
    out.properties[name] = convertBfclParam(def);
  }
  return out;
}

function functionDocToSchema(fn) {
  return { name: fn.name, description: fn.description || '', parameters: bfclParamsToJsonSchema(fn.parameters || {}) };
}

// ---------------------------------------------------------------------------
// BFCL ground-truth call strings: `name(kw='v', n=3, tags=['a'])`.
//
// Multi-turn ground truth is a list of call STRINGS, not structured
// calls. This is a small recursive-descent parser for the Python
// literal syntax they use: single/double-quoted strings with
// backslash escapes, ints, floats, True/False/None, lists, dicts,
// tuples. It is quote-aware (call arguments contain commas inside
// strings), which a naive split would corrupt. Verified against all
// 4,625 ground-truth calls in the bundle (see tests).
// ---------------------------------------------------------------------------

function parseBfclCallString(s) {
  const src = String(s);
  let i = 0;
  function skipWs() { while (i < src.length && /\s/.test(src[i])) i++; }
  function parseString() {
    const quote = src[i++];
    let out = '';
    while (i < src.length) {
      const c = src[i++];
      if (c === '\\' && i < src.length) {
        const e = src[i++];
        if (e === 'n') out += '\n';
        else if (e === 't') out += '\t';
        else if (e === 'r') out += '\r';
        else if (e === 'u' && src.slice(i, i + 4).match(/^[0-9a-fA-F]{4}$/)) { out += String.fromCharCode(parseInt(src.slice(i, i + 4), 16)); i += 4; }
        else out += e;
      } else if (c === quote) {
        return out;
      } else {
        out += c;
      }
    }
    throw new Error('unterminated string in call: ' + s);
  }
  function parseNumber() {
    const m = src.slice(i).match(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/);
    if (!m) throw new Error('bad number in call: ' + s);
    i += m[0].length;
    return Number(m[0]);
  }
  function parseValue() {
    skipWs();
    const c = src[i];
    if (c === "'" || c === '"') return parseString();
    if (c === '[') {
      i++;
      const arr = [];
      skipWs();
      if (src[i] === ']') { i++; return arr; }
      for (;;) {
        arr.push(parseValue());
        skipWs();
        if (src[i] === ',') { i++; continue; }
        if (src[i] === ']') { i++; return arr; }
        throw new Error('expected , or ] in call: ' + s);
      }
    }
    if (c === '{') {
      i++;
      const obj = {};
      skipWs();
      if (src[i] === '}') { i++; return obj; }
      for (;;) {
        skipWs();
        let key;
        if (src[i] === "'" || src[i] === '"') {
          key = parseString();
        } else {
          const m = src.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*/);
          if (!m) throw new Error('expected dict key in call: ' + s);
          key = m[0];
          i += key.length;
        }
        skipWs();
        if (src[i] !== ':') throw new Error('expected : in dict in call: ' + s);
        i++;
        obj[key] = parseValue();
        skipWs();
        if (src[i] === ',') { i++; continue; }
        if (src[i] === '}') { i++; return obj; }
        throw new Error('expected , or } in call: ' + s);
      }
    }
    if (c === '(') {
      i++;
      const arr = [];
      skipWs();
      if (src[i] === ')') { i++; return arr; }
      for (;;) {
        arr.push(parseValue());
        skipWs();
        if (src[i] === ',') { i++; skipWs(); if (src[i] === ')') { i++; return arr; } continue; }
        if (src[i] === ')') { i++; return arr; }
        throw new Error('expected , or ) in call: ' + s);
      }
    }
    if (src.slice(i).startsWith('True')) { i += 4; return true; }
    if (src.slice(i).startsWith('False')) { i += 5; return false; }
    if (src.slice(i).startsWith('None')) { i += 4; return null; }
    if (c === '-' || (c >= '0' && c <= '9')) return parseNumber();
    throw new Error('cannot parse value at offset ' + i + ' in call: ' + s);
  }
  skipWs();
  const nameMatch = src.slice(i).match(/^[A-Za-z_][A-Za-z0-9_.]*/);
  if (!nameMatch) throw new Error('cannot parse function name in call: ' + s);
  const name = nameMatch[0];
  i += name.length;
  skipWs();
  if (src[i] !== '(') throw new Error('expected ( in call: ' + s);
  i++;
  const args = [];
  skipWs();
  if (src[i] === ')') { i++; return { name, args }; }
  for (;;) {
    skipWs();
    const ident = src.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*/);
    let key = null;
    if (ident) {
      let j = i + ident[0].length;
      while (j < src.length && /\s/.test(src[j])) j++;
      if (src[j] === '=') { key = ident[0]; i = j + 1; }
    }
    const value = parseValue();
    args.push({ key, value });
    skipWs();
    if (src[i] === ',') { i++; continue; }
    if (src[i] === ')') { i++; break; }
    throw new Error('expected , or ) in call: ' + s);
  }
  return { name, args };
}

// Render a structured {name, args} call back to a BFCL call string
// for the Python simulator. Positional args are not produced: the
// model always calls with named arguments.
function renderPythonLiteral(v) {
  if (v === null || v === undefined) return 'None';
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'None';
  if (typeof v === 'string') {
    return "'" + v.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t') + "'";
  }
  if (Array.isArray(v)) return '[' + v.map(renderPythonLiteral).join(', ') + ']';
  if (typeof v === 'object') {
    return '{' + Object.entries(v).map(([k, val]) => renderPythonLiteral(String(k)) + ': ' + renderPythonLiteral(val)).join(', ') + '}';
  }
  return renderPythonLiteral(String(v));
}

function formatBfclCall(name, args) {
  const parts = Object.entries(args || {}).map(([k, v]) => k + '=' + renderPythonLiteral(v));
  return name + '(' + parts.join(', ') + ')';
}

// Resolve positional args in a parsed ground-truth call to named args
// using the function's parameter order from its doc (properties are
// ordered in the JSON). E.g. sort('final_report.pdf') -> {file_name: ...}.
function resolvePositionalArgs(parsed, fnDoc) {
  const props = fnDoc && fnDoc.parameters && fnDoc.parameters.properties
    ? Object.keys(fnDoc.parameters.properties) : [];
  const args = {};
  let pos = 0;
  for (const a of parsed.args) {
    if (a.key) { args[a.key] = a.value; continue; }
    const name = props[pos];
    if (!name) throw new Error('cannot resolve positional arg ' + pos + ' of ' + parsed.name + ' (no parameter at that position)');
    args[name] = a.value;
    pos++;
  }
  return args;
}

// ---------------------------------------------------------------------------
// Multi-turn / memory function docs.
// BFCL ships the function docs for multi-turn, memory and web_search in
// multi_turn_func_doc/ (one JSONL file per API class). The class ->
// file mapping is the official one from bfcl_eval's
// CLASS_FILE_PATH_MAPPING (TwitterAPI's docs live in posting_api.json).
// ---------------------------------------------------------------------------

const MULTI_TURN_FUNC_DOC_FILES = {
  GorillaFileSystem: 'gorilla_file_system.json',
  MathAPI: 'math_api.json',
  MessageAPI: 'message_api.json',
  TwitterAPI: 'posting_api.json',
  TicketAPI: 'ticket_api.json',
  TradingBot: 'trading_bot.json',
  TravelAPI: 'travel_booking.json',
  VehicleControlAPI: 'vehicle_control.json',
  WebSearchAPI: 'web_search.json',
  MemoryAPI_kv: 'memory_kv.json',
  MemoryAPI_vector: 'memory_vector.json',
  MemoryAPI_rec_sum: 'memory_rec_sum.json'
};

function loadFuncDocs(dataDir, involvedClasses) {
  const docs = {}; // function name -> { fn, className }
  const missing = [];
  for (const cls of involvedClasses || []) {
    const file = MULTI_TURN_FUNC_DOC_FILES[cls];
    if (!file) { missing.push(cls + ' (no func-doc mapping)'); continue; }
    const full = path.join(dataDir, 'multi_turn_func_doc', file);
    if (!fs.existsSync(full)) { missing.push(cls + ' (missing file ' + file + ')'); continue; }
    for (const line of fs.readFileSync(full, 'utf8').split(/\r?\n/).filter(Boolean)) {
      try {
        const fn = JSON.parse(line);
        if (fn && fn.name) docs[fn.name] = { fn, className: cls };
      } catch { /* skip bad line */ }
    }
  }
  return { docs, missing };
}

function loadMemoryPrereq(dataDir, scenario) {
  const file = path.join(dataDir, 'memory_prereq_conversation', 'memory_' + scenario + '.json');
  if (!fs.existsSync(file)) return null;
  const turns = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    // Official BFCL: the prereq entries for a scenario form ONE
    // conversation chain (each depends on all previous). Every memory
    // task in the scenario is seeded with the whole chain, in order.
    for (const turn of (entry.question || [])) {
      for (const m of turn) turns.push({ role: m.role || 'user', content: String(m.content || '') });
    }
  }
  return turns.length ? turns : null;
}

function loadBfcl(limit, opts) {
  const spread = !!(opts && opts.spread);
  const found = findBfclDataDir();
  if (!found.dir) {
    return {
      status: 'blocked',
      tasks: [],
      reason: 'BFCL v4 data not present. The bfcl-eval PyPI package BUNDLES the data (20 BFCL_v4_*.json files + possible_answer/ ground truth), so installing it is the fix: `pip install bfcl-eval` (needs ~3 GB, mostly torch via sentence-transformers) + `pip install soundfile` (an undeclared qwen-agent dependency the bfcl CLI needs), then set BFCL_DATA_DIR to the installed package data dir, or let the loader find it via python3. Tried: ' + (found.tried || []).join('; ')
    };
  }
  // Categories are per-file JSONL; ground truth lives in
  // possible_answer/<same filename> as {id, ground_truth: [...]}.
  // The ground-truth SHAPE differs by category:
  //   - single-turn: [{fn: {param: [acceptable values...]}}] (the
  //     harness scorer takes the FIRST acceptable value per param;
  //     the OFFICIAL grade is `bfcl evaluate`).
  //   - multi-turn: [[call strings per turn], ...] — one list per
  //     recorded turn; an empty list is the turn where the model
  //     must call NOTHING (miss_func / miss_param irrelevance turn).
  //   - memory / web_search: [acceptable final answers...] — the
  //     model answers in free text after the seeded conversation
  //     (memory) or after searching (web_search); scored by
  //     contains-match against an acceptable answer.
  const files = fs.readdirSync(found.dir).filter((f) => /^BFCL_v4_.*\.json$/.test(f)).sort();
  const tasks = [];
  // With --spread, load everything and round-robin across categories
  // afterwards; without it, take the first `want` rows in file order.
  const want = spread ? Infinity : (limit || 200);
  for (const file of files) {
    if (tasks.length >= want) break;
    // format_sensitivity is a config mapping (ids per category), not
    // a JSONL task file — skip it.
    if (file === 'BFCL_v4_format_sensitivity.json') continue;
    const category = file.replace(/^BFCL_v4_/, '').replace(/\.json$/, '');
    const gtById = {};
    const gtFile = path.join(found.dir, 'possible_answer', file);
    if (fs.existsSync(gtFile)) {
      for (const line of fs.readFileSync(gtFile, 'utf8').split(/\r?\n/).filter(Boolean)) {
        try { const row = JSON.parse(line); if (row.id) gtById[row.id] = row.ground_truth; } catch { /* skip bad line */ }
      }
    }
    const isMultiTurn = category.indexOf('multi_turn') === 0;
    for (const line of fs.readFileSync(path.join(found.dir, file), 'utf8').split(/\r?\n/).filter(Boolean)) {
      if (tasks.length >= want) break;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      const turns = Array.isArray(row.question) ? row.question : [];
      const firstUser = (turns[0] || []).find((m) => m.role === 'user');
      const fns = Array.isArray(row.function) ? row.function : [];
      const gt = gtById[row.id];

      // --- multi-turn categories -------------------------------------
      if (isMultiTurn) {
        const task = buildMultiTurnTask(row, category, gt, found.dir);
        tasks.push(task);
        continue;
      }

      // --- memory category -------------------------------------------
      if (category === 'memory') {
        const prereq = loadMemoryPrereq(found.dir, row.scenario);
        const answers = Array.isArray(gt) ? gt.map(String) : null;
        if (!prereq || !answers || !answers.length) {
          tasks.push({
            id: String(row.id), benchmark: 'bfcl', prompt: firstUser ? String(firstUser.content || '') : '',
            tools: [], functionSchemas: [], expected: null, category,
            supported: false,
            unsupportedReason: !prereq
              ? 'memory task has no prerequisite conversation in memory_prereq_conversation/'
              : 'memory task has no ground-truth answers in possible_answer/'
          });
          continue;
        }
        tasks.push({
          id: String(row.id), benchmark: 'bfcl', prompt: firstUser ? String(firstUser.content || '') : '',
          tools: [], functionSchemas: [], expected: { answers },
          kind: 'memory', prereqTurns: prereq, category,
          supported: true, unsupportedReason: null
        });
        continue;
      }

      // --- web_search category ---------------------------------------
      if (category === 'web_search') {
        const { docs, missing } = loadFuncDocs(found.dir, row.involved_classes || ['WebSearchAPI']);
        const answers = Array.isArray(gt) ? gt.map(String) : null;
        if (!answers || !answers.length || missing.length) {
          tasks.push({
            id: String(row.id), benchmark: 'bfcl', prompt: firstUser ? String(firstUser.content || '') : '',
            tools: [], functionSchemas: [], expected: null, category,
            supported: false,
            unsupportedReason: !answers || !answers.length
              ? 'web_search task has no ground-truth answers in possible_answer/'
              : 'web_search function docs missing: ' + missing.join('; ')
          });
          continue;
        }
        const schemas = Object.values(docs).map((d) => functionDocToSchema(d.fn));
        tasks.push({
          id: String(row.id), benchmark: 'bfcl', prompt: firstUser ? String(firstUser.content || '') : '',
          tools: schemas.map((s) => s.name), functionSchemas: schemas,
          expected: { answers }, kind: 'web_search', category,
          supported: true, unsupportedReason: null
        });
        continue;
      }

      // --- live_relevance: no bundled ground truth -------------------
      // The function list is present, but there is no
      // possible_answer/BFCL_v4_live_relevance.json in the bundle, so
      // no score can be derived here. Skipped (never failed); the
      // official `bfcl evaluate` grades it.
      if (category === 'live_relevance') {
        tasks.push({
          id: String(row.id), benchmark: 'bfcl', prompt: firstUser ? String(firstUser.content || '') : '',
          tools: fns.map((f) => f.name),
          functionSchemas: fns.map((f) => functionDocToSchema(f)),
          expected: null, category,
          supported: false,
          unsupportedReason: 'live_relevance has no bundled ground truth (no possible_answer/BFCL_v4_live_relevance.json); grade with the official `bfcl evaluate`'
        });
        continue;
      }

      // --- single-turn categories (unchanged from 0.1.0) -------------
      let expected = null;
      if (gt && gt[0]) {
        const fnName = Object.keys(gt[0])[0];
        const params = gt[0][fnName] || {};
        const args = {};
        for (const [k, v] of Object.entries(params)) args[k] = Array.isArray(v) ? v[0] : v;
        expected = { function: fnName, args };
      } else if (category === 'irrelevance' || category === 'live_irrelevance') {
        // Hallucination categories have no ground-truth file: the
        // correct behaviour is to call NO function. The scorer
        // passes when the model makes no tool call.
        expected = { function: null, args: null, noCall: true };
      }
      // A live_irrelevance row with no function list at all is still
      // a genuine no-call task: the model has nothing to call and
      // must answer in text. Supported (was unsupported in 0.1.0).
      const supported = true;
      tasks.push({
        id: String(row.id || category + '-' + tasks.length),
        benchmark: 'bfcl',
        prompt: firstUser ? String(firstUser.content || '') : '',
        tools: fns.map((f) => f.name),
        functionSchemas: fns.map((f) => functionDocToSchema(f)),
        expected,
        category,
        supported,
        unsupportedReason: null
      });
    }
  }
  if (!tasks.length) {
    return { status: 'blocked', tasks: [], reason: 'BFCL data dir found at ' + found.dir + ' but no tasks parsed from it.' };
  }
  const selected = spread ? spreadTasks(tasks, limit || 200) : tasks;
  return { status: 'ready', tasks: selected, reason: selected.length + ' BFCL v4 cases from ' + found.via + (spread ? ' (spread round-robin across categories)' : '') + ' (ground truth: first acceptable value per param; official grade is `bfcl evaluate`)' };
}

// Build one multi-turn task. The function docs live in
// multi_turn_func_doc/ (referenced by involved_classes) and are
// attached per turn: `excluded_function` is removed from every turn,
// and `missed_function[turn]` is removed from that turn only —
// exactly as BFCL's own populate_test_cases_with_predefined_functions
// does. Ground truth is parsed from call strings into structured
// calls (positional args resolved via the function doc). A task is
// supported only when every ground-truth call parses AND names a
// function the model is actually given; anything else loads as
// unsupported with the reason, never as a failure.
function buildMultiTurnTask(row, category, gt, dataDir) {
  const base = {
    id: String(row.id), benchmark: 'bfcl',
    prompt: '', tools: [], functionSchemas: [], expected: null, category,
    multiTurn: true, supported: false, unsupportedReason: null
  };
  const turns = Array.isArray(row.question) ? row.question : [];
  if (!turns.length) { base.unsupportedReason = 'multi-turn task has no question turns'; return base; }
  if (!Array.isArray(gt) || gt.length !== turns.length) {
    base.unsupportedReason = 'multi-turn ground truth missing or turn count (' + (Array.isArray(gt) ? gt.length : 'none') + ') does not match question turns (' + turns.length + ')';
    return base;
  }
  const { docs, missing } = loadFuncDocs(dataDir, row.involved_classes || []);
  if (missing.length) { base.unsupportedReason = 'multi-turn function docs missing: ' + missing.join('; '); return base; }
  const excluded = new Set(row.excluded_function || []);
  const missedByTurn = row.missed_function || {};
  const turnSchemas = [];
  const expectedTurns = [];
  const allSchemas = [];
  const seenSchema = new Set();
  for (let t = 0; t < turns.length; t++) {
    // missed_function keys are 1-based turn numbers in the bundled
    // data (verified: the empty ground-truth turn is key-1 in 200 of
    // 203 cases; no ground-truth call ever names an excluded
    // function). A function missed in turn k returns for later turns.
    const missed = new Set(missedByTurn[String(t + 1)] || []);
    const schemas = [];
    for (const [name, entry] of Object.entries(docs)) {
      if (excluded.has(name) || missed.has(name)) continue;
      const s = functionDocToSchema(entry.fn);
      schemas.push(s);
      if (!seenSchema.has(name)) { seenSchema.add(name); allSchemas.push(s); }
    }
    turnSchemas.push(schemas);
    const expectedCalls = [];
    for (const callStr of (gt[t] || [])) {
      let parsed;
      try { parsed = parseBfclCallString(callStr); } catch (err) {
        base.unsupportedReason = 'multi-turn ground-truth call does not parse (turn ' + t + '): ' + err.message;
        return base;
      }
      const entry = docs[parsed.name];
      if (!entry) { base.unsupportedReason = 'multi-turn ground-truth call names unknown function ' + parsed.name + ' (turn ' + t + ')'; return base; }
      if (excluded.has(parsed.name)) { base.unsupportedReason = 'multi-turn ground-truth call names excluded function ' + parsed.name + ' (turn ' + t + ')'; return base; }
      if (!schemas.some((s) => s.name === parsed.name)) { base.unsupportedReason = 'multi-turn ground-truth call names function ' + parsed.name + ' which is not offered in turn ' + t + ' (turn ' + t + ')'; return base; }
      let args;
      try { args = resolvePositionalArgs(parsed, entry.fn); } catch (err) {
        base.unsupportedReason = 'multi-turn ground-truth call args do not resolve (turn ' + t + '): ' + err.message;
        return base;
      }
      expectedCalls.push({ function: parsed.name, args });
    }
    expectedTurns.push(expectedCalls);
  }
  return Object.assign(base, {
    prompt: (() => { const u = (turns[0] || []).find((m) => m.role === 'user'); return u ? String(u.content || '') : ''; })(),
    turns: turns.map((turn) => turn.map((m) => ({ role: m.role || 'user', content: String(m.content || '') }))),
    expectedTurns,
    turnSchemas,
    functionSchemas: allSchemas,
    tools: allSchemas.map((s) => s.name),
    missedByTurn,
    initialConfig: row.initial_config || {},
    involvedClasses: row.involved_classes || [],
    longContext: category.indexOf('long_context') >= 0,
    supported: true
  });
}

function loadGaia(limit) {
  const candidates = [
    process.env.GAIA_DATA_DIR,
    path.join(process.env.HOME || '', '.cache', 'huggingface', 'hub', 'datasets--gaia-benchmark--GAIA'),
    path.join(ROOT, 'gaia-data')
  ].filter(Boolean);
  for (const dir of candidates) {
    const file = path.join(dir, 'validation.jsonl');
    const alt = path.join(dir, 'validation.json');
    if (fs.existsSync(file) || fs.existsSync(alt)) {
      const src = fs.existsSync(file) ? file : alt;
      let rows;
      if (src.endsWith('.jsonl')) {
        rows = fs.readFileSync(src, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
      } else {
        rows = JSON.parse(fs.readFileSync(src, 'utf8'));
      }
      const tasks = (Array.isArray(rows) ? rows : []).slice(0, limit || 165).map((q) => ({
        id: String(q.task_id || q.id || ''),
        benchmark: 'gaia',
        prompt: q.Question || q.question || '',
        tools: ['web-fetch', 'read-file', 'write-file', 'calculator'],
        expected: q.Final_answer || q.final_answer || q.answer || '',
        level: q.Level || q.level || null
      }));
      return { status: 'ready', tasks, reason: tasks.length + ' GAIA validation questions from ' + src };
    }
  }
  return {
    status: 'blocked',
    tasks: [],
    reason: 'GAIA validation set not present. The dataset gaia-benchmark/GAIA is GATED on Hugging Face ("gated":"auto"): an unauthenticated download returns HTTP 401 (verified 2026-11-28). Needs a Hugging Face account that has accepted the GAIA terms + HF_TOKEN set, then `huggingface-cli download gaia-benchmark/GAIA` or GAIA_DATA_DIR pointing at the files.'
  };
}

function loadTau(limit) {
  const candidates = [
    process.env.TAU2_DIR,
    path.join(ROOT, 'tau2-bench'),
    path.join(ROOT, 'tau-bench')
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'tau2'))) {
      return {
        status: 'ready',
        tasks: [],
        reason: 'tau2-bench checkout found at ' + dir + ' — but the harness does not yet enumerate its tasks; run the official `tau2 run` command for grading and import its results. Set --limit to choose the task count. (Loader enumeration is a Phase 2 follow-up, not a score.)'
      };
    }
  }
  return {
    status: 'blocked',
    tasks: [],
    reason: 'tau2-bench not present. It is not on PyPI (pip install tau2-bench: "No matching distribution found", verified 2026-11-28). It must be cloned: `git clone https://github.com/sierra-research/tau2-bench.git` — git clone of github.com is BLOCKED in this VM. Set TAU2_DIR to a checkout made on a machine with GitHub access. Also needs a user-simulator model (official runs use gpt-5.2).'
  };
}

function loadAider(limit) {
  const candidates = [
    process.env.AIDER_BENCH_DIR,
    path.join(ROOT, 'aider-bench'),
    path.join(process.env.HOME || '', '.aider', 'benchmark')
  ].filter(Boolean);
  for (const dir of candidates) {
    const file = path.join(dir, 'exercises.json');
    if (fs.existsSync(file)) {
      const all = JSON.parse(fs.readFileSync(file, 'utf8'));
      const tasks = (Array.isArray(all) ? all : all.exercises || []).slice(0, limit || 225).map((e) => ({
        id: String(e.id || e.name || ''),
        benchmark: 'aider',
        prompt: e.instructions || e.prompt || '',
        tools: ['read-file', 'write-file', 'list-files', 'search-content'],
        language: e.language || '',
        testCommand: e.test_command || e.testCommand || '',
        repo: e.dir || e.path || ''
      }));
      return { status: 'ready', tasks, reason: tasks.length + ' Aider polyglot exercises from ' + file };
    }
  }
  return {
    status: 'blocked',
    tasks: [],
    reason: 'Aider polyglot exercise data not present. The aider-chat package installs from PyPI (verified 2026-11-28), but the 225 Exercism exercises are fetched by the aider repo benchmark scripts / `aider --benchmark` run, which needs a model key and downloads from Exercism. Set AIDER_BENCH_DIR to a directory with exercises.json (id, language, instructions, test_command).'
  };
}

function load(benchmark, limit, opts) {
  switch (benchmark) {
    case 'fixtures': return loadFixtures();
    case 'bfcl': return loadBfcl(limit, opts);
    case 'gaia': return loadGaia(limit);
    case 'tau': return loadTau(limit);
    case 'aider': return loadAider(limit);
    default: return { status: 'blocked', tasks: [], reason: 'Unknown benchmark: ' + benchmark + ' (fixtures|bfcl|gaia|tau|aider)' };
  }
}

// Round-robin across categories: take one task from each category in
// turn until `want` tasks are selected (or all categories exhausted).
// Deterministic — no randomness — so a --spread run is reproducible.
// Used by loadBfcl when opts.spread is set; without it the loader
// takes the first `want` rows in file order, which for BFCL v4 means
// --limit 200 is 200 irrelevance tasks and nothing else.
function spreadTasks(tasks, want) {
  const byCat = {};
  const order = [];
  for (const t of tasks) {
    const c = t.category || 'task';
    if (!byCat[c]) { byCat[c] = []; order.push(c); }
    byCat[c].push(t);
  }
  const picked = [];
  let idx = 0;
  while (picked.length < want) {
    let added = false;
    for (const c of order) {
      if (picked.length >= want) break;
      const next = byCat[c][idx];
      if (next) { picked.push(next); added = true; }
    }
    if (!added) break;
    idx++;
  }
  return picked;
}

module.exports = {
  load, loadFixtures, loadBfcl, loadGaia, loadTau, loadAider, spreadTasks,
  bfclParamsToJsonSchema, convertBfclParam, parseBfclCallString, formatBfclCall,
  resolvePositionalArgs, loadFuncDocs, loadMemoryPrereq, buildMultiTurnTask
};

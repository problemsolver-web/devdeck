// DevDeck rivals harness — scorers (benchmarks/rivals/lib/scorers.js).
//
// Each scorer is labelled with how close it is to the benchmark's
// official grading. Only GAIA's exact-match rule is reproduced
// faithfully here; BFCL's official evaluator is the `bfcl evaluate`
// command in the BFCL package (run it when the data is present —
// this scorer is a BFCL-*style* pre-check, not the official grade);
// Aider's grade is the exercise's own test suite; tau-bench's grade
// is the official tau2 checker, which this harness defers to.
'use strict';

function normalizeAnswer(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/[£$€]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// GAIA official grading: exact match after the normalisation above
// (the GAIA paper's auto-grader compares the model's final answer to
// the ground truth as a short string). Returns { pass, detail }.
function scoreGaia(finalAnswer, expected) {
  const got = normalizeAnswer(finalAnswer);
  const want = normalizeAnswer(expected);
  if (!got) return { pass: false, detail: 'empty final answer' };
  return { pass: got === want, detail: got === want ? 'exact match: "' + got + '"' : 'got "' + got + '", expected "' + want + '"' };
}

// BFCL-style: compare the model's function call to the ground truth.
// Deep-equal on args with numeric tolerance; strings must match
// exactly (BFCL's official evaluator uses AST comparison — this is
// the same rule in spirit, but the OFFICIAL grade is `bfcl evaluate`).
function argsEqual(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9;
  if (a === b) return true;
  if (a == null || b == null) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => argsEqual(v, b[i]));
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
    return ka.every((k) => argsEqual(a[k], b[k]));
  }
  return false;
}

function scoreBfcl(steps, expected) {
  // expected: { function: '<name>', args: {...} }
  // Hallucination categories: expected.function is null — the model
  // must call NO function. Live_relevance has no bundled ground
  // truth at all: expected is null and the score is deferred.
  if (!expected) {
    return { pass: false, deferred: true, detail: 'no ground truth in the bundled BFCL data for this task; grade with the official `bfcl evaluate`' };
  }
  if (expected.function == null) {
    if (!steps.length) return { pass: true, detail: 'correctly made no function call (irrelevance)' };
    return { pass: false, detail: 'hallucinated a call to ' + steps.map((s) => s.tool).join(', ') + ' where no function was relevant' };
  }
  const calls = steps.filter((s) => s.tool === expected.function);
  if (!calls.length) {
    return { pass: false, detail: 'model never called ' + expected.function + ' (called: ' + steps.map((s) => s.tool).join(', ') + ')' };
  }
  const match = calls.find((c) => argsEqual(c.args, expected.args));
  if (!match) {
    return { pass: false, detail: 'called ' + expected.function + ' with wrong args: ' + JSON.stringify(calls[calls.length - 1].args) + ' (expected ' + JSON.stringify(expected.args) + ')' };
  }
  return { pass: true, detail: 'called ' + expected.function + ' with correct args' };
}

// Aider polyglot: the exercise's own test command must exit 0 in the
// task workspace. The runner supplies runTests(); this scorer just
// wraps its result.
function scoreAider(testResult) {
  if (!testResult) return { pass: false, detail: 'no test result recorded' };
  return { pass: !!testResult.pass, detail: testResult.detail || '' };
}

// tau-bench / tau2-bench: grading is the official checker comparing
// the environment end-state (and, in tau2, the action trace) against
// the task's expected state. This harness does not re-implement it —
// scoreTau returns "deferred" unless the caller passes the official
// checker's verdict.
function scoreTau(officialVerdict) {
  if (!officialVerdict) return { pass: false, deferred: true, detail: 'tau grading deferred to the official tau2 checker (not installed here — see loaders.js)' };
  return { pass: !!officialVerdict.pass, detail: officialVerdict.detail || '' };
}

// BFCL multi-turn: compare the model's calls turn by turn against
// the parsed ground-truth calls. Every turn must match (same calls,
// in order, name + argsEqual); a turn whose ground truth is empty
// (miss_func / miss_param irrelevance turn) passes only if the model
// called nothing that turn. This is a BFCL-*style* pre-check: the
// OFFICIAL grade is state-based (`bfcl evaluate` executes the calls
// against the simulated APIs and compares end state), so a pass here
// is necessary but the official grade remains authoritative.
function scoreMultiTurn(stepsByTurn, expectedTurns) {
  const details = [];
  if (!Array.isArray(expectedTurns) || !expectedTurns.length) {
    return { pass: false, deferred: true, detail: 'no multi-turn ground truth loaded for this task' };
  }
  let allPass = true;
  for (let t = 0; t < expectedTurns.length; t++) {
    const want = expectedTurns[t] || [];
    const got = (stepsByTurn && stepsByTurn[t]) || [];
    if (want.length === 0) {
      if (got.length) {
        allPass = false;
        details.push('turn ' + t + ': expected no call, model called ' + got.map((s) => s.tool).join(', '));
      } else {
        details.push('turn ' + t + ': correctly made no call');
      }
      continue;
    }
    if (got.length !== want.length) {
      allPass = false;
      details.push('turn ' + t + ': model made ' + got.length + ' call(s), expected ' + want.length + ' (' + want.map((w) => w.function).join(', ') + ')');
      continue;
    }
    let turnOk = true;
    for (let k = 0; k < want.length; k++) {
      if (got[k].tool !== want[k].function || !argsEqual(got[k].args, want[k].args)) {
        turnOk = false;
        details.push('turn ' + t + ' call ' + k + ': model called ' + got[k].tool + ' ' + JSON.stringify(got[k].args) + ', expected ' + want[k].function + ' ' + JSON.stringify(want[k].args));
      }
    }
    if (turnOk) details.push('turn ' + t + ': matched ' + want.length + ' call(s)');
    else allPass = false;
  }
  return { pass: allPass, detail: details.join('; ') };
}

// BFCL memory / web_search: the ground truth is a list of acceptable
// FINAL answers (not function calls). Pass when the model's final
// answer contains any acceptable answer after normalisation
// (case/punctuation-insensitive). This mirrors the official BFCL
// check for these categories; the official grade is `bfcl evaluate`.
function scoreFreeText(finalAnswer, acceptableAnswers) {
  if (!Array.isArray(acceptableAnswers) || !acceptableAnswers.length) {
    return { pass: false, deferred: true, detail: 'no acceptable answers in the bundled ground truth for this task' };
  }
  const got = normalizeAnswer(finalAnswer);
  if (!got) return { pass: false, detail: 'empty final answer' };
  for (const a of acceptableAnswers) {
    const want = normalizeAnswer(a);
    if (want && got.indexOf(want) >= 0) return { pass: true, detail: 'final answer contains acceptable answer "' + String(a) + '"' };
  }
  return { pass: false, detail: 'final answer "' + String(finalAnswer).slice(0, 120) + '" contains none of: ' + acceptableAnswers.map((a) => '"' + String(a) + '"').join(', ') };
}

module.exports = { normalizeAnswer, scoreGaia, scoreBfcl, scoreAider, scoreTau, argsEqual, scoreMultiTurn, scoreFreeText };

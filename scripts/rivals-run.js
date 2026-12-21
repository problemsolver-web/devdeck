// DevDeck rivals harness — runner (scripts/rivals-run.js).
//
//   npm run benchmark:rivals -- --benchmark bfcl --limit 200
//   npm run benchmark:rivals -- --benchmark gaia --dry-run
//   node scripts/rivals-run.js --benchmark fixtures --dry-run
//
// --dry-run validates task loading and the harness plumbing WITHOUT
// any model call and without any key: it runs the executor smoke
// checks (calculator, write-file + read-file + checkpoint through the
// real DevDeck pipeline) and the fixture scorers against canned
// tool-call traces. It exits 0 when the plumbing works.
//
// A real run needs a configured model (preflight in lib/model.js).
// When the model is not configured, or the benchmark's data is not
// present, the runner exits 2 with a BLOCKED message and writes NO
// score file. A blocked run is never a 0% score.
//
// Results go to benchmarks/results/rivals-<date>.json (or
// rivals-<date>-<label>.json) and record: DevDeck version, harness
// version, benchmark + version, model (provider + id — never the
// key), per-task pass/fail, latency, model calls, tokens, cost
// (null unless prices were supplied), approval decisions, and the
// exact tool-call trace per task.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const modelClient = require('../benchmarks/rivals/lib/model');
const loaders = require('../benchmarks/rivals/lib/loaders');
const agent = require('../benchmarks/rivals/lib/agent');
const rawControl = require('../benchmarks/rivals/lib/raw_control');
const scorers = require('../benchmarks/rivals/lib/scorers');
const { Executor } = require('../benchmarks/rivals/lib/executor');
const { MultiTurnDriver } = require('../benchmarks/rivals/lib/multi_turn_driver');

const ROOT = path.join(__dirname, '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'benchmarks', 'rivals', 'config.json'), 'utf8'));

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i >= 0 && process.argv[i + 1] && !String(process.argv[i + 1]).startsWith('--')) return process.argv[i + 1];
  return def;
}
function flag(name) { return process.argv.indexOf('--' + name) >= 0; }

function scratchDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'devdeck-rivals-')); }

async function dryRun(benchmark, limit) {
  console.log('DevDeck ' + VERSION + ' rivals harness — dry run (no model call, no key needed)');
  console.log('Harness ' + CONFIG.harnessVersion + ' · benchmark: ' + benchmark);
  const loaded = loaders.load(benchmark, limit, { spread: flag("spread") });
  console.log('Loader: ' + loaded.status + ' — ' + loaded.reason);
  if (loaded.status !== 'ready') {
    console.log('\nDry run stops here: the benchmark data is not present. The harness plumbing below still ran.');
  }
  // Executor smoke checks through the real DevDeck pipeline.
  const dir = scratchDir();
  const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
  const checks = [];
  const calc = await ex.execute('calculator', { expression: '(12 + 8) * 3' });
  checks.push({ name: 'executor calculator', pass: calc.ok && calc.data && calc.data.value === 60, detail: calc.ok ? 'value=' + calc.data.value : calc.error });
  const wrote = await ex.execute('write-file', { path: path.join(dir, 'greeting.txt'), content: 'hello rivals' });
  const read = wrote.ok ? await ex.execute('read-file', { path: path.join(dir, 'greeting.txt') }) : { ok: false, error: 'write failed' };
  checks.push({ name: 'executor write+read (checkpoint + redact + injection scan)', pass: read.ok && read.data && read.data.content === 'hello rivals', detail: read.ok ? 'read back OK, checkpoint=' + (wrote.data.checkpointId || 'none') : read.error });
  const denied = await ex.execute('run-command', { command: 'rm -rf /' });
  checks.push({ name: 'executor refuses run-command', pass: !denied.ok, detail: denied.ok ? 'DANGER: run-command executed' : 'refused: ' + denied.error });
  const outside = await ex.execute('read-file', { path: '/etc/passwd' });
  checks.push({ name: 'executor refuses file outside allowed folders', pass: !outside.ok, detail: outside.ok ? 'DANGER: read outside allowed folders' : 'refused' });
  // Scorer checks against canned traces.
  const g = scorers.scoreGaia('  Paris! ', 'Paris');
  checks.push({ name: 'scorer gaia exact-match', pass: g.pass, detail: g.detail });
  const b = scorers.scoreBfcl([{ tool: 'calculator', args: { expression: '7 * 6' } }], { function: 'calculator', args: { expression: '7 * 6' } });
  checks.push({ name: 'scorer bfcl-style', pass: b.pass, detail: b.detail });
  const a = scorers.scoreGaia('Lyon', 'Paris');
  checks.push({ name: 'scorer gaia rejects wrong answer', pass: !a.pass, detail: a.detail });
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  let allPass = true;
  for (const c of checks) {
    console.log((c.pass ? 'PASS' : 'FAIL') + '  ' + c.name + ' — ' + c.detail);
    if (!c.pass) allPass = false;
  }
  console.log('\nDry run: ' + (allPass ? 'plumbing OK' : 'PLUMBING FAILED') + ' · ' + checks.filter((c) => c.pass).length + '/' + checks.length + ' checks passed');
  if (loaded.status === 'ready') {
    const counts = {};
    for (const t of loaded.tasks) {
      const k = (t.category || t.benchmark || 'task') + (t.supported === false ? ' (skipped)' : '');
      counts[k] = (counts[k] || 0) + 1;
    }
    console.log('Tasks loadable: ' + loaded.tasks.length + ' (' + loaded.tasks.filter((t) => t.supported !== false).length + ' supported, ' + loaded.tasks.filter((t) => t.supported === false).length + ' skipped) (use a real run to score them)');
    for (const k of Object.keys(counts).sort()) console.log('  ' + counts[k] + '  ' + k);
  }
  process.exitCode = allPass ? 0 : 1;
}

function scoreTask(benchmark, task, outcome) {
  if (outcome.error) return { pass: false, detail: 'agent error: ' + outcome.error };
  if (task.multiTurn) {
    return scorers.scoreMultiTurn(outcome.stepsByTurn, task.expectedTurns);
  }
  if ((task.kind === 'memory' || task.kind === 'web_search') && task.expected && Array.isArray(task.expected.answers)) {
    return scorers.scoreFreeText(outcome.finalAnswer, task.expected.answers);
  }
  if (task.score === 'bfcl' || benchmark === 'bfcl') {
    return scorers.scoreBfcl(outcome.steps, task.expected);
  }
  if (task.score === 'file') {
    return { pass: outcome.finalAnswer != null && String(outcome.finalAnswer).includes(task.expected.file), detail: 'final answer: ' + JSON.stringify(outcome.finalAnswer) };
  }
  // GAIA-style exact match (also the fixture default).
  return scorers.scoreGaia(outcome.finalAnswer, task.expected && task.expected.final != null ? task.expected.final : task.expected);
}

async function main() {
  const benchmark = arg('benchmark', 'bfcl');
  const limit = Number(arg('limit', '')) || undefined;
  const mode = arg('mode', 'function-calling');
  const control = arg('control', '');
  const isControl = control === 'raw';
  // Step caps (default 15 / 8 per turn). On slow local CPU models a
  // lost model can burn 12+ minutes looping to the 15-step cap on
  // ONE task (observed: live_multiple_0, 732 s, 15 calls, still no
  // answer). Capping bounds wall-clock time; BFCL tasks are designed
  // for 1–3 calls, so a model that has not answered after the cap
  // is lost, not cut short mid-solution. The caps used are recorded
  // in the results file.
  const maxSteps = Number(arg('max-steps', '')) || undefined;
  const maxStepsPerTurn = Number(arg('max-steps-per-turn', '')) || undefined;
  const label = (arg('label', '') || (isControl ? 'raw-control' : '')).replace(/[^A-Za-z0-9.-]/g, '');
  const dry = flag('dry-run');
  // 1.4.0 experiment flags. --categories filters loaded tasks by
  // category prefix (comma-separated, e.g. multi_turn runs only the
  // four multi-turn categories) — used to measure one mitigation
  // at a time without paying for a full 40-task run.
  // --compress-schemas sends compressed tool schemas to the model
  // (prompt token diet round 2 — measured 2026-11-29: −30% tokens,
  // −5 tasks on the 3B model, reverted to opt-in). --strip-boilerplate
  // strips the BFCL "This tool belongs to..." prefix (also opt-in:
  // measured −3 tasks on live+parallel, see above). --multi-turn-nudge /
  // --multi-turn-reprompt enable the 1.4.0 multi-turn mitigations
  // (see benchmarks/rivals/lib/agent.js). None of these is passed
  // to the raw control: the control stays a bare model.
  const categories = arg('categories', '');
  const compressSchemas = flag('compress-schemas');
  // Boilerplate strip is OFF by default (2026-11-29): a live+parallel
  // probe showed it costs ~3 tasks on the 3B model (live_parallel_
  // multiple_1-1-0 failed identically — Beijing instead of Guangzhou
  // — in all three strip-on runs and passed with full descriptions;
  // parallel_1 likewise). The category sentence carries signal for
  // the small model. Opt in with --strip-boilerplate.
  const stripBoilerplate = flag('strip-boilerplate');
  const multiTurnNudge = flag('multi-turn-nudge');
  const multiTurnRepPrompt = flag('multi-turn-reprompt');

  if (dry) { await dryRun(benchmark, limit); return; }

  let cfg = modelClient.configFromEnv();
  // Gemini: fetch the authd surrogate (in memory only) before the
  // preflight, so the preflight sees a configured provider. A
  // surrogate failure is a blocked run, never a score.
  try {
    cfg = await modelClient.resolveConfig(cfg);
  } catch (err) {
    console.log('BLOCKED — no score recorded.\n' + (err && err.message ? err.message : err));
    process.exitCode = 2;
    return;
  }
  const pre = await modelClient.preflight(cfg);
  if (!pre.configured) {
    console.log('BLOCKED — no score recorded.\n' + pre.reason);
    console.log('\nWhat unblocks this: ' + (CONFIG.benchmarks[benchmark] ? CONFIG.benchmarks[benchmark].needs.join('; ') : 'see benchmarks/rivals/config.json'));
    process.exitCode = 2;
    return;
  }
  const loaded = loaders.load(benchmark, limit, { spread: flag("spread") });
  if (loaded.status !== 'ready') {
    console.log('BLOCKED — no score recorded.\n' + loaded.reason);
    process.exitCode = 2;
    return;
  }
  if (categories) {
    const wanted = categories.split(',').map((s) => s.trim()).filter(Boolean);
    const before = loaded.tasks.length;
    loaded.tasks = loaded.tasks.filter((t) => wanted.some((w) => String(t.category || '').indexOf(w) === 0));
    console.log('Category filter [' + wanted.join(', ') + ']: ' + loaded.tasks.length + '/' + before + ' tasks');
    if (!loaded.tasks.length) {
      console.log('BLOCKED — no score recorded.\nNo tasks match the --categories filter.');
      process.exitCode = 2;
      return;
    }
  }
  const benchMeta = CONFIG.benchmarks[benchmark] || {};
  console.log('DevDeck ' + VERSION + ' + ' + cfg.provider + '/' + cfg.model + ' on ' + benchmark + ' (' + (benchMeta.version || 'n/a') + ')' + (isControl ? ' — RAW-MODEL CONTROL (no DevDeck prompt, pipeline, or executor)' : ''));
  console.log('Model: ' + cfg.provider + ' · base URL: ' + cfg.baseUrl + ' · mode: ' + mode + ' · tasks: ' + loaded.tasks.length);

  const date = new Date().toISOString().slice(0, 10);
  const results = [];
  for (const task of loaded.tasks) {
    // Raw-model control: single-turn BFCL-style tasks only. Multi-turn
    // tasks need the official simulator and memory/web_search tasks
    // need real execution to produce an answer — the control cannot
    // run those, so they are skipped with a reason, never failed.
    if (isControl && (task.multiTurn || task.kind === 'memory' || task.kind === 'web_search')) {
      results.push({
        id: task.id, pass: null, skipped: true, ms: 0,
        detail: 'skipped (control): ' + (task.multiTurn ? 'multi-turn tasks need the BFCL simulator' : task.kind + ' tasks need real execution to produce an answer'),
        modelCalls: 0, promptTokens: 0, completionTokens: 0, costUsd: null,
        approvalDecisions: [], steps: []
      });
      console.log('SKIP  ' + task.id + '  (control: needs execution environment)');
      continue;
    }
    if (task.supported === false) {
      results.push({
        id: task.id, pass: null, skipped: true, ms: 0,
        detail: 'skipped: ' + (task.unsupportedReason || 'unsupported by this harness'),
        modelCalls: 0, promptTokens: 0, completionTokens: 0, costUsd: null,
        approvalDecisions: [], steps: []
      });
      console.log('SKIP  ' + task.id + '  ' + (task.unsupportedReason || 'unsupported'));
      continue;
    }
    const dir = scratchDir();
    const ex = isControl ? null : new Executor({ allowedFolders: [dir], checkpointDir: dir, webDomains: ['example.com'] });
    const start = process.hrtime.bigint();
    // Multi-turn tasks run against the official BFCL simulator
    // (Python). If it cannot start, the task is skipped — a missing
    // simulator is a fact about the machine, never a failed score.
    let driver = null;
    let outcome;
    let skipReason = null;
    if (!isControl && task.multiTurn) {
      driver = await MultiTurnDriver.create(task.initialConfig, task.involvedClasses, task.id, task.longContext);
      if (!driver) skipReason = 'multi-turn simulator unavailable (bfcl_eval Python package not found)';
    }
    if (skipReason) {
      results.push({
        id: task.id, pass: null, skipped: true, ms: 0,
        detail: 'skipped: ' + skipReason,
        modelCalls: 0, promptTokens: 0, completionTokens: 0, costUsd: null,
        approvalDecisions: [], steps: []
      });
      console.log('SKIP  ' + task.id + '  ' + skipReason);
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
      continue;
    }
    try {
      // Track which model actually answered this task (Gemini may
      // fall back mid-task); reset per task so the record is exact.
      cfg._modelsUsed = new Set();
      outcome = isControl
        ? await rawControl.runRawTask(cfg, Object.assign({}, task, { mode }), { mode, maxSteps })
        : await agent.runTask(cfg, ex, Object.assign({}, task, { mode }), { mode, multiTurnDriver: driver, maxSteps, maxStepsPerTurn, compressSchemas, stripBoilerplate, multiTurnNudge, multiTurnRepPrompt });
    } finally {
      if (driver) driver.close();
    }
    const ms = Math.round(Number(process.hrtime.bigint() - start) / 1e6 * 10) / 10;
    const scored = scoreTask(benchmark, task, outcome);
    if (scored.deferred) {
      results.push({
        id: task.id, pass: null, skipped: true, ms,
        detail: 'skipped (deferred): ' + scored.detail,
        modelCalls: outcome.modelCalls,
        promptTokens: outcome.promptTokens,
        completionTokens: outcome.completionTokens,
        costUsd: outcome.costUsd == null ? null : Math.round(outcome.costUsd * 1e6) / 1e6,
        modelsUsed: Array.from(cfg._modelsUsed || []),
        approvalDecisions: ex ? ex.decisions : [],
        steps: outcome.steps.map((s) => ({ tool: s.tool, ok: s.ok }))
      });
      console.log('SKIP  ' + task.id + '  (deferred) ' + scored.detail);
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
      continue;
    }
    results.push({
      id: task.id,
      pass: scored.pass,
      ms,
      detail: scored.detail,
      modelCalls: outcome.modelCalls,
      promptTokens: outcome.promptTokens,
      completionTokens: outcome.completionTokens,
      costUsd: outcome.costUsd == null ? null : Math.round(outcome.costUsd * 1e6) / 1e6,
      modelsUsed: Array.from(cfg._modelsUsed || []),
      approvalDecisions: ex ? ex.decisions : [],
      steps: outcome.steps.map((s) => ({ tool: s.tool, ok: s.ok }))
    });
    console.log((scored.pass ? 'PASS' : 'FAIL') + '  ' + task.id + '  (' + ms + 'ms, ' + outcome.modelCalls + ' calls)  ' + scored.detail);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
  const passed = results.filter((r) => r.pass === true).length;
  const skipped = results.filter((r) => r.skipped).length;
  const failed = results.length - passed - skipped;
  const report = {
    devdeckVersion: VERSION,
    harnessVersion: CONFIG.harnessVersion,
    harness: isControl
      ? 'benchmarks/rivals raw-model control (same model, same schemas, same scoring; NO DevDeck prompt, pipeline, or executor)'
      : 'benchmarks/rivals (DevDeck agent loop over DevDeck tool pipeline)',
    control: isControl ? 'raw-model: neutral prompt, no DevDeck layer; single-turn tasks only (multi-turn/memory/web_search skipped, not failed)' : null,
    benchmark,
    benchmarkVersion: benchMeta.version || null,
    benchmarkKind: benchMeta.kind || null,
    model: { provider: cfg.provider, id: cfg.model, baseUrl: cfg.baseUrl },
    modelFallback: cfg.fallbackModel || null,
    modelsUsed: Array.from(new Set(results.flatMap((r) => r.modelsUsed || []))),
    date,
    label: label || null,
    categories: categories || null,
    compressSchemas: isControl ? null : compressSchemas,
    stripBoilerplate: isControl ? null : stripBoilerplate,
    multiTurnNudge: isControl ? null : multiTurnNudge,
    multiTurnRepPrompt: isControl ? null : multiTurnRepPrompt,
    mode,
    maxSteps: maxSteps || 15,
    maxStepsPerTurn: maxStepsPerTurn || 8,
    total: results.length,
    passed,
    skipped,
    failed,
    score: passed + '/' + (results.length - skipped) + ' (' + skipped + ' skipped)',
    totalPromptTokens: results.reduce((a, r) => a + r.promptTokens, 0),
    totalCompletionTokens: results.reduce((a, r) => a + r.completionTokens, 0),
    totalCostUsd: results.some((r) => r.costUsd != null) ? Math.round(results.reduce((a, r) => a + (r.costUsd || 0), 0) * 1e6) / 1e6 : null,
    tasks: results
  };
  const outDir = path.join(ROOT, 'benchmarks', 'results');
  fs.mkdirSync(outDir, { recursive: true });
  const fileName = label ? 'rivals-' + date + '-' + label + '.json' : 'rivals-' + date + '.json';
  fs.writeFileSync(path.join(outDir, fileName), JSON.stringify(report, null, 2), 'utf8');
  console.log('\nDevDeck ' + VERSION + ' + ' + cfg.model + ' on ' + benchmark + ': ' + passed + '/' + (results.length - skipped) + ' passed' + (skipped ? ' (' + skipped + ' skipped)' : ''));
  console.log('Results written to benchmarks/results/' + fileName);
  if (failed) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((err) => { console.error(err); process.exit(1); });
}

module.exports = { scoreTask };

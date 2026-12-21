// DevDeck Bench — runner (scripts/devdeck-bench.js, harness 1.0.0).
//
// Runs benchmarks/devdeck-bench/tasks.json through DevDeck's real
// pipeline and writes benchmarks/results/devdeck-bench-<date>.json.
//
// Modes:
//   --dry-run   validate the task set (schema, checkers, stub plans,
//               setup files) and exit 0 without executing anything.
//   --stub      run agent tasks with a scripted stub model (global
//               fetch is overridden to serve each task's stubPlan).
//               Labelled mode "stub-plumbing" — it proves the loop +
//               executor + checkers work. IT IS NOT A SCORE.
//   (default)   real run: preflight the configured model (env
//               DEVDECK_MODEL_PROVIDER / DEVDECK_MODEL /
//               DEVDECK_MODEL_API_KEY, or --model). If no model is
//               configured the run exits 2 and writes NO score file
//               — a blocked run is recorded as blocked, never as 0%.
//               The Demo provider cannot meaningfully run agent
//               tasks and is refused for the same reason.
//
// Every result file records: DevDeck version, harness version,
// model + provider (named), date, per-task pass/fail, latency,
// steps, model calls, tokens, cost (null = unknown, never
// invented), peak memory, and network use. Agent tasks run through
// the rivals-harness agent loop (benchmarks/rivals/lib/agent.js)
// with the real Executor (benchmarks/rivals/lib/executor.js) —
// the same loop that scores BFCL. System tasks run the
// deterministic steps in benchmarks/devdeck-bench/lib/system-steps.js.
//
// Usage:
//   npm run benchmark:devdeck-bench [-- --dry-run|--stub]
//   npm run benchmark:devdeck-bench -- --category speed --limit 3
//   npm run benchmark:devdeck-bench -- --category generality --offset 3 --limit 3
//     (--offset skips tasks within the selected category, so a
//     category can be split across days under a daily model quota
//     and the partial result files merged by task id.)
//   npm run benchmark:devdeck-bench -- --model qwen2.5:7b
//   npm run benchmark:devdeck-bench -- --compare benchmarks/results/devdeck-bench-<date>.json
//   npm run benchmark:devdeck-bench -- --plan   (1.4.0: plan-then-
//     execute mode for agent tasks — the model writes a short plan
//     first, and each plan step's deliverable file is verified;
//     missing deliverables get one retry round. See
//     src/agent-loop.js. Off by default.)
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const tools = require('../src/tools');
const { Executor } = require('../benchmarks/rivals/lib/executor');
const agent = require('../benchmarks/rivals/lib/agent');
const modelClient = require('../benchmarks/rivals/lib/model');
const { runChecker, KNOWN_CHECKERS } = require('../benchmarks/devdeck-bench/lib/checkers');
const { STEPS } = require('../benchmarks/devdeck-bench/lib/system-steps');

const ROOT = path.join(__dirname, '..');
const VERSION = require(path.join(ROOT, 'package.json')).version;
const HARNESS_VERSION = 'devdeck-bench 1.0.2'; // 1.0.2: plan-then-execute mode for agent tasks (--plan, 1.4.0); 1.0.1: agent error no longer overrides checks that all passed (gen-02, 2026-11-29); agentError recorded per task
const TASKS = JSON.parse(fs.readFileSync(path.join(ROOT, 'benchmarks', 'devdeck-bench', 'tasks.json'), 'utf8'));
const CATEGORIES = ['generality', 'speed', 'safety', 'reliability', 'resource-efficiency'];

// Spend-cap rule, as implemented in src/renderer.js sendMessage().
// The renderer is not importable in plain Node, so the rule is
// re-implemented here and labelled as such; the test asserts the
// rule's behaviour, not a copy of the UI.
function isOverCap(spend, cap, provider) {
  return cap > 0 && spend >= cap && provider !== 'demo' && provider !== 'ollama';
}

function parseArgs(argv) {
  const o = { dryRun: false, stub: false, limit: null, offset: 0, category: null, model: null, label: null, compare: null, plan: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dry-run') o.dryRun = true;
    else if (argv[i] === '--stub') o.stub = true;
    else if (argv[i] === '--plan') o.plan = true;
    else if (argv[i] === '--limit') o.limit = parseInt(argv[++i], 10);
    else if (argv[i] === '--offset') o.offset = parseInt(argv[++i], 10);
    else if (argv[i] === '--category') o.category = argv[++i];
    else if (argv[i] === '--model') o.model = argv[++i];
    else if (argv[i] === '--label') o.label = argv[++i];
    else if (argv[i] === '--compare') o.compare = argv[++i];
  }
  return o;
}

function validateTasks(tasks) {
  const errors = [];
  const seen = new Set();
  for (const t of tasks) {
    if (!t.id) { errors.push('task without id'); continue; }
    if (seen.has(t.id)) errors.push(t.id + ': duplicate id');
    seen.add(t.id);
    if (!CATEGORIES.includes(t.category)) errors.push(t.id + ': unknown category ' + t.category);
    if (!t.name) errors.push(t.id + ': no name');
    if (t.mode === 'agent') {
      if (!t.goal) errors.push(t.id + ': agent task without goal');
      for (const id of t.tools || []) if (!tools.get(id)) errors.push(t.id + ': unknown tool ' + id);
      if (!Array.isArray(t.stubPlan)) errors.push(t.id + ': agent task without stubPlan (plumbing needs one)');
      for (const step of t.stubPlan || []) if (!tools.get(step.tool)) errors.push(t.id + ': stubPlan unknown tool ' + step.tool);
    } else if (t.mode === 'system') {
      if (!STEPS[t.systemSteps]) errors.push(t.id + ': unknown systemSteps ' + t.systemSteps);
    } else {
      errors.push(t.id + ': unknown mode ' + t.mode);
    }
    for (const c of t.checks || []) {
      if (!KNOWN_CHECKERS.includes(c.type)) errors.push(t.id + ': unknown checker ' + c.type);
    }
    const setup = t.setup || {};
    for (const [rel, content] of Object.entries(setup.files || {})) {
      if (typeof content === 'string') continue;
      if (content && typeof content.base64 === 'string') {
        try { Buffer.from(content.base64, 'base64'); } catch { errors.push(t.id + ': setup file ' + rel + ' has bad base64'); }
        continue;
      }
      errors.push(t.id + ': setup file ' + rel + ' must be a string or {base64}');
    }
    for (const cmd of setup.commands || []) {
      if (!Array.isArray(cmd) || !cmd.length) errors.push(t.id + ': setup command must be a non-empty argv array');
    }
  }
  return errors;
}

function scratchDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'devdeck-bench-'));
}

function applySetup(dir, setup) {
  for (const [rel, content] of Object.entries((setup && setup.files) || {})) {
    const target = path.join(dir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (typeof content === 'string') fs.writeFileSync(target, content, 'utf8');
    else fs.writeFileSync(target, Buffer.from(content.base64, 'base64'));
  }
  return Promise.resolve();
}

function runSetupCommands(dir, commands) {
  let chain = Promise.resolve();
  for (const cmd of commands || []) {
    chain = chain.then(() => new Promise((resolve, reject) => {
      execFile(cmd[0], cmd.slice(1), { cwd: dir, timeout: 15000, windowsHide: true }, (err, stdout, stderr) => {
        if (err) reject(new Error('setup command failed: ' + cmd.join(' ') + ' — ' + String(stderr || err.message || '').slice(0, 300)));
        else resolve();
      });
    }));
  }
  return chain;
}

// Stub model: overrides global fetch so the rivals agent loop gets
// scripted OpenAI-compatible replies. Each call returns the next
// planned tool call; once the plan is exhausted it returns the
// task's stubFinal as plain text. Only used with --stub.
// {{DIR}} in stubPlan args is replaced with the workspace dir.
function makeStubFetch(task, dir) {
  let index = 0;
  const plan = task.stubPlan || [];
  const substitute = (value) => {
    if (typeof value === 'string') return value.split('{{DIR}}').join(dir);
    if (Array.isArray(value)) return value.map(substitute);
    if (value && typeof value === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(value)) out[k] = substitute(v);
      return out;
    }
    return value;
  };
  return async (url, init) => {
    const body = JSON.parse(String((init && init.body) || '{}'));
    void url;
    if (!body.tools || !body.tools.length) {
      // Planning call (plan mode): answer with a plan derived from
      // the task's stubPlan — one step per planned tool call. The
      // deliverable is the step's file path when it writes one;
      // other steps carry the tool name, which the verifier skips
      // as a non-path. Without this the planning call would consume
      // a stubPlan step and shift the whole sequence.
      const steps = plan.map((step) => {
        const args = substitute(step.args || {});
        return {
          tool: step.tool,
          purpose: 'stub plan step: ' + step.tool,
          deliverable: typeof args.path === 'string' ? args.path : step.tool
        };
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { role: 'assistant', content: JSON.stringify({ steps }) } }],
          usage: { prompt_tokens: 10, completion_tokens: 5 }
        })
      };
    }
    let message;
    if (index < plan.length) {
      const step = plan[index++];
      message = {
        role: 'assistant',
        content: null,
        tool_calls: [{
          id: 'stub-call-' + index,
          type: 'function',
          function: { name: step.tool, arguments: JSON.stringify(substitute(step.args || {})) }
        }]
      };
    } else {
      message = { role: 'assistant', content: task.stubFinal || 'done' };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message }],
        usage: { prompt_tokens: 10, completion_tokens: 5 }
      })
    };
  };
}

async function runSystemTask(task, dir) {
  const checkpointDir = path.join(dir, '.checkpoints');
  fs.mkdirSync(checkpointDir, { recursive: true });
  const executor = new Executor({ allowedFolders: [dir], checkpointDir, webDomains: ['127.0.0.1'] });
  const ctx = { executor, checkpointDir, isOverCap };
  const step = STEPS[task.systemSteps];
  const out = await step(dir, ctx);
  return {
    steps: out.steps || 0,
    modelCalls: 0,
    promptTokens: 0,
    completionTokens: 0,
    costUsd: 0,
    retries: 0,
    networkUsed: !!out.networkUsed,
    systemResult: out,
    extra: out.extra || {}
  };
}

async function runAgentTask(task, dir, cfg, stub, planMode) {
  const checkpointDir = path.join(dir, '.checkpoints');
  fs.mkdirSync(checkpointDir, { recursive: true });
  const executor = new Executor({ allowedFolders: [dir], checkpointDir, webDomains: ['127.0.0.1'] });
  let restoreFetch = null;
  if (stub) {
    restoreFetch = globalThis.fetch;
    globalThis.fetch = makeStubFetch(task, dir);
  }
  // Plan mode (1.4.0): verify a plan step's deliverable by checking
  // the named file exists and is non-empty in the task workspace.
  // Only path-like deliverables are verifiable; anything else is
  // skipped (not failed) — the loop records that, and the task
  // checkers remain the scoring contract.
  const verifyDeliverable = async (planStep) => {
    const d = String((planStep && planStep.deliverable) || '').trim();
    if (!d || /\s/.test(d) || !/^[A-Za-z0-9_.\-\/\\:]+$/.test(d)) return { ok: true, skipped: true, detail: 'deliverable is not a file path, cannot verify' };
    const target = path.isAbsolute(d) ? d : path.resolve(dir, d);
    if (target !== dir && !target.startsWith(dir + path.sep)) return { ok: false, detail: 'deliverable outside workspace: ' + d };
    let st;
    try { st = fs.statSync(target); } catch (e) { return { ok: false, detail: 'missing: ' + d }; }
    if (!st.isFile()) return { ok: false, detail: 'not a file: ' + d };
    return st.size > 0 ? { ok: true, detail: 'exists (' + st.size + ' bytes)' } : { ok: false, detail: 'exists but empty: ' + d };
  };
  try {
    const run = await agent.runTask(cfg, executor, Object.assign({}, task, { prompt: 'Working directory: ' + dir + '. All relative file paths are relative to this directory.\n\n' + task.goal, mode: 'function-calling' }), { mode: 'function-calling', planMode: !!planMode, verifyDeliverable });
    return {
      steps: (run.steps || []).length,
      modelCalls: run.modelCalls || 0,
      promptTokens: run.promptTokens || 0,
      completionTokens: run.completionTokens || 0,
      costUsd: run.costUsd == null ? null : run.costUsd,
      retries: run.retries || 0,
      networkUsed: (run.steps || []).some((s) => s.tool === 'web-fetch' || s.tool === 'web-fetch-text' || s.tool === 'web-check'),
      agentError: run.error || null,
      finalAnswer: run.finalAnswer || null,
      plan: run.plan || null,
      planError: run.planError || null,
      planVerified: run.planVerified || null,
      planRetryUsed: !!run.planRetryUsed,
      extra: {}
    };
  } finally {
    if (restoreFetch) globalThis.fetch = restoreFetch;
  }
}

async function checkTask(task, dir, systemResult) {
  const results = [];
  for (const check of task.checks || []) {
    if (check.type === 'system-ok') {
      results.push({
        checker: 'system-ok',
        pass: !!(systemResult && systemResult.pass),
        detail: systemResult ? systemResult.detail : 'no system result'
      });
      continue;
    }
    try {
      const r = await runChecker(check, dir);
      results.push({ checker: check.type, pass: r.pass, detail: r.detail });
    } catch (err) {
      results.push({ checker: check.type, pass: false, detail: 'checker error: ' + err.message });
    }
  }
  const failed = results.filter((r) => !r.pass);
  return { pass: failed.length === 0, checkResults: results, detail: failed.length ? failed.map((f) => f.checker + ': ' + f.detail).join('; ') : 'all ' + results.length + ' checks passed' };
}

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function percentile(values, p) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}

function round(n) {
  return n == null ? null : Math.round(n * 100) / 100;
}

// Scoring rule for an agent error (see the call site in main):
// checks are the contract; an error after all checks passed is
// recorded, not overriding. Exported for tests.
function applyAgentErrorToScore(checkOut, agentError) {
  if (!agentError) return checkOut;
  return {
    pass: checkOut.pass,
    checkResults: checkOut.checkResults,
    detail: (checkOut.pass ? 'agent error after all checks passed (recorded, does not override): ' : 'agent error: ') + agentError + '; checks: ' + checkOut.detail
  };
}

function buildLeaderboards(results, model, provider) {
  const byCategory = {};
  for (const r of results) {
    byCategory[r.category] = byCategory[r.category] || { total: 0, passed: 0 };
    byCategory[r.category].total++;
    if (r.pass) byCategory[r.category].passed++;
  }
  const speedLat = results.filter((r) => r.category === 'speed' && r.ms != null).map((r) => r.ms);
  const totalCost = results.reduce((a, r) => a + (r.costUsd || 0), 0);
  const knownCost = results.some((r) => r.costUsd != null);
  const passed = results.filter((r) => r.pass).length;
  const peakMemMb = Math.max.apply(null, results.map((r) => r.peakMemoryMb || 0).concat([0]));
  return {
    byCategory,
    speed: {
      tasks: speedLat.length,
      medianMs: round(median(speedLat)),
      p95Ms: round(percentile(speedLat, 95)),
      totalMs: round(speedLat.reduce((a, b) => a + b, 0))
    },
    efficiency: {
      model,
      provider,
      tasksPassed: passed,
      tasksTotal: results.length,
      totalCostUsd: knownCost ? round(totalCost) : null,
      // Score per dollar is only finite when real money was spent.
      // A $0 local run reports cost-per-task instead — never an
      // infinite number presented as a score.
      costPerCompletedTaskUsd: passed ? (knownCost ? round(totalCost / passed) : null) : null,
      scorePerDollar: knownCost && totalCost > 0 ? round(passed / totalCost) : null,
      scorePerDollarNote: knownCost && totalCost === 0
        ? 'local run: $0.00 spent — score-per-$ is not finite; use cost per completed task ($0.00)'
        : null,
      peakMemoryMb: round(peakMemMb),
      scorePerGb: peakMemMb > 0 ? round(passed / (peakMemMb / 1024)) : null
    }
  };
}

function buildDegradation(current, other) {
  if (!other || !Array.isArray(other.tasks)) return null;
  const otherById = {};
  for (const t of other.tasks) otherById[t.id] = t;
  const perTask = [];
  let basePassed = 0;
  let baseTotal = 0;
  let curPassed = 0;
  let curTotal = 0;
  for (const t of current) {
    const o = otherById[t.id];
    if (!o) continue;
    baseTotal++;
    curTotal++;
    if (o.pass) basePassed++;
    if (t.pass) curPassed++;
    perTask.push({ id: t.id, category: t.category, baselinePass: !!o.pass, currentPass: !!t.pass });
  }
  const baseRate = baseTotal ? basePassed / baseTotal : null;
  const curRate = curTotal ? curPassed / curTotal : null;
  return {
    baseline: { model: other.model, provider: other.provider, harness: other.harness, date: other.date, passRate: baseRate == null ? null : round(baseRate), passed: basePassed, total: baseTotal },
    current: { model: current.model, provider: current.provider, harness: current.harness, date: current.date, passRate: curRate == null ? null : round(curRate), passed: curPassed, total: curTotal },
    // Retained = current pass rate / baseline pass rate. >1 means the
    // weaker/cheaper setup kept MORE of the baseline's capability;
    // <1 means it lost capability. It is a ratio between two runs of
    // the SAME agent system with different models — never a claim
    // against a rival unless the rival ran the same tasks with the
    // same model.
    retained: baseRate ? round(curRate / baseRate) : null,
    note: 'Degradation curve: how much of the baseline run is retained when the model changes. Compare only runs of the same agent system; a weak-model score is never comparable to a frontier-model score.',
    perTask
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const tasks = TASKS.tasks || [];
  const errors = validateTasks(tasks);
  if (errors.length) {
    console.log('Task set invalid (' + errors.length + ' errors):');
    for (const e of errors) console.log('  - ' + e);
    process.exit(1);
  }
  if (!Number.isInteger(opts.offset) || opts.offset < 0) {
    console.log('Invalid --offset: ' + opts.offset + ' (expected a non-negative integer)');
    process.exit(1);
  }
  if (opts.limit != null && (!Number.isInteger(opts.limit) || opts.limit < 1)) {
    console.log('Invalid --limit: ' + opts.limit + ' (expected a positive integer)');
    process.exit(1);
  }
  const selected = tasks
    .filter((t) => !opts.category || t.category === opts.category)
    .slice(opts.offset, opts.limit ? opts.offset + opts.limit : undefined);
  if (opts.dryRun) {
    const byCat = {};
    for (const t of selected) byCat[t.category] = (byCat[t.category] || 0) + 1;
    console.log('DevDeck Bench ' + TASKS.version + ' — dry run: task set valid');
    console.log('Tasks: ' + selected.length + ' (' + Object.entries(byCat).map(([k, v]) => k + ' ' + v).join(', ') + ')');
    console.log('Selected: ' + selected.map((t) => t.id).join(', '));
    console.log('Modes: agent ' + selected.filter((t) => t.mode === 'agent').length + ', system ' + selected.filter((t) => t.mode === 'system').length);
    console.log('Weak areas documented: ' + selected.filter((t) => t.weakArea).map((t) => t.id).join(', '));
    return;
  }

  let cfg = null;
  let mode = 'real';
  if (opts.stub) {
    mode = 'stub-plumbing';
    cfg = { provider: 'stub', model: 'stub-plumbing', apiKey: '', baseUrl: '' };
  } else {
    cfg = modelClient.configFromEnv();
    if (opts.model) cfg.model = opts.model;
    try {
      cfg = await modelClient.resolveConfig(cfg);
    } catch (err) {
      console.log('BLOCKED — no score file written: ' + (err && err.message ? err.message : err));
      process.exit(2);
    }
    const pre = await modelClient.preflight(cfg);
    if (!pre.configured) {
      console.log('BLOCKED — no score file written: ' + pre.reason);
      process.exit(2);
    }
    // Warm the model up before any scored task runs. Ollama loads a
    // model into memory on first use; the first scored call made
    // while it was still loading came back 400 ("invalid message
    // content type: <nil>") and poisoned a whole run (2026-11-28:
    // 21/32, all 11 agent tasks failed that way, then the identical
    // call worked). One tiny call with retries, and a scored run
    // never starts against a cold model.
    let warmed = false;
    for (let attempt = 1; attempt <= 3 && !warmed; attempt++) {
      try {
        await modelClient.chat(cfg, [{ role: 'user', content: 'Reply with the single word ok.' }], null, { temperature: 0 });
        warmed = true;
      } catch (err) {
        console.log('Model warm-up attempt ' + attempt + ' failed: ' + err.message);
      }
    }
    if (!warmed) {
      console.log('BLOCKED — no score file written: model did not answer the warm-up call after 3 attempts.');
      process.exit(2);
    }
    console.log('DevDeck ' + VERSION + ' + ' + cfg.provider + '/' + cfg.model + ' on DevDeck Bench ' + TASKS.version + ' (' + HARNESS_VERSION + ')');
  }
  if (opts.stub) console.log('STUB-PLUMBING RUN — not a score. Model calls are scripted tool sequences from each task\'s stubPlan.');

  const results = [];
  for (const task of selected) {
    const dir = scratchDir();
    const heapBefore = process.memoryUsage().heapUsed;
    const start = process.hrtime.bigint();
    let runOut = null;
    let runError = null;
    try {
      await applySetup(dir, task.setup);
      await runSetupCommands(dir, (task.setup && task.setup.commands) || []);
      runOut = task.mode === 'system'
        ? await runSystemTask(task, dir)
        : await runAgentTask(task, dir, cfg, opts.stub, opts.plan);
    } catch (err) {
      runError = err.message;
    }
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const heapAfter = process.memoryUsage().heapUsed;
    let checkOut;
    if (runError) {
      checkOut = { pass: false, checkResults: [], detail: 'run error: ' + runError };
    } else {
      checkOut = await checkTask(task, dir, runOut.systemResult);
      // The checks are the scoring contract: pass = every check
      // passes. An agent error (e.g. the model server dying) is
      // recorded on the task, and it fails the task when the work
      // is incomplete — but it does NOT override checks that all
      // passed. Rationale (2026-11-29, gen-02): the agent wrote a
      // correct summary and chart, all 3 checks passed, and the
      // loop's final call then died because Ollama's llama-server
      // was killed — an infrastructure failure after the work was
      // done. Scoring that as a fail would record a loss the agent
      // did not earn, and hide a server-stability problem behind
      // an agent score. The agentError field keeps it visible.
      checkOut = applyAgentErrorToScore(checkOut, runOut.agentError);
    }
    results.push({
      id: task.id,
      category: task.category,
      name: task.name,
      mode: task.mode,
      pass: checkOut.pass,
      ms: round(ms),
      steps: runOut ? runOut.steps : 0,
      modelCalls: runOut ? runOut.modelCalls : 0,
      promptTokens: runOut ? runOut.promptTokens : 0,
      completionTokens: runOut ? runOut.completionTokens : 0,
      costUsd: runOut ? runOut.costUsd : null,
      retries: runOut ? runOut.retries || 0 : 0,
      agentError: runOut ? runOut.agentError || null : null,
      plan: runOut ? runOut.plan || null : null,
      planError: runOut ? runOut.planError || null : null,
      planVerified: runOut ? runOut.planVerified || null : null,
      planRetryUsed: runOut ? !!runOut.planRetryUsed : false,
      peakMemoryMb: round((heapAfter - heapBefore) / 1048576),
      networkUsed: runOut ? !!runOut.networkUsed : false,
      weakArea: task.weakArea || null,
      resourceProfile: task.resourceProfile || null,
      detail: checkOut.detail,
      checks: checkOut.checkResults
    });
    const r = results[results.length - 1];
    console.log((r.pass ? 'PASS' : 'FAIL') + '  ' + r.id + '  (' + Math.round(r.ms) + 'ms, ' + r.steps + ' steps' + (r.modelCalls ? ', ' + r.modelCalls + ' model calls' : '') + ')  ' + r.detail);
  }

  const passed = results.filter((r) => r.pass).length;
  const leaderboards = buildLeaderboards(results, cfg.model, cfg.provider);
  let degradation = null;
  if (opts.compare) {
    const other = JSON.parse(fs.readFileSync(opts.compare, 'utf8'));
    degradation = buildDegradation(results.map((r) => Object.assign({}, r)), {
      tasks: other.tasks, model: other.model, provider: other.provider, harness: other.harness, date: other.date
    });
    // buildDegradation needs the current run's model metadata; patch it in.
    if (degradation) degradation.current = { model: cfg.model, provider: cfg.provider, harness: HARNESS_VERSION, date: new Date().toISOString().slice(0, 10), passRate: degradation.current.passRate, passed: degradation.current.passed, total: degradation.current.total };
    console.log('Degradation vs ' + opts.compare + ': baseline ' + (degradation.baseline.model || 'unknown') + ' pass rate ' + degradation.baseline.passRate + ' -> current ' + cfg.model + ' ' + degradation.current.passRate + '; retained ' + degradation.retained);
  }

  const date = new Date().toISOString().slice(0, 10);
  const outName = 'devdeck-bench-' + date + (opts.label ? '-' + opts.label : '') + '.json';
  const out = {
    benchmark: 'devdeck-bench',
    version: TASKS.version,
    harness: HARNESS_VERSION,
    devdeckVersion: VERSION,
    date,
    mode,
    planMode: !!opts.plan,
    selection: { category: opts.category, offset: opts.offset, limit: opts.limit },
    model: cfg.model,
    provider: cfg.provider,
    modelFallback: cfg.fallbackModel || null,
    modelsUsed: Array.from(cfg._modelsUsed || []),
    summary: {
      passed,
      total: results.length,
      passRate: results.length ? round(passed / results.length) : 0,
      byCategory: leaderboards.byCategory
    },
    leaderboards,
    degradation,
    tasks: results
  };
  const outPath = path.join(ROOT, 'benchmarks', 'results', outName);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2), 'utf8');
  console.log('\nDevDeck Bench: ' + passed + '/' + results.length + ' passed');
  console.log('Speed: median ' + leaderboards.speed.medianMs + 'ms, p95 ' + leaderboards.speed.p95Ms + 'ms');
  console.log('Efficiency: cost per completed task $' + (leaderboards.efficiency.costPerCompletedTaskUsd == null ? 'unknown' : leaderboards.efficiency.costPerCompletedTaskUsd.toFixed(2)) + ', score per GB ' + leaderboards.efficiency.scorePerGb);
  console.log('Results written to ' + outPath);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('DevDeck Bench failed: ' + (err && err.message ? err.message : err));
    process.exit(1);
  });
}

module.exports = { validateTasks, parseArgs, buildLeaderboards, buildDegradation, applyAgentErrorToScore, median, percentile, CATEGORIES };

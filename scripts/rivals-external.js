#!/usr/bin/env node
// Rival head-to-head runner — scripts/rivals-external.js
//
// Runs one chunk of the BFCL 40-task spread against an external rival
// agent (Hermes / OpenCode / Aider) through benchmarks/rivals/lib/
// rival_driver.js, scoring with the existing scorers. Plan and
// fairness caveats: ~/workspace/proactivity/rival-headtohead-plan.md.
//
// Quota discipline: --daily-call-budget (default 18) hard-stops the
// chunk; progress is kept in a state file next to the results so the
// remainder resumes next quota day under the same label — completed
// tasks are never re-run, and no score file is written for an
// incomplete chunk (the state file is the record until the chunk
// completes, then the result file is written and state removed).
//
// --dry-run uses a mock rival (canned replies, zero model/API calls)
// to prove the pipeline end to end. Dry-run writes NOTHING to
// benchmarks/results/.
//
// Usage:
//   node scripts/rivals-external.js --rival hermes|opencode|aider \
//     --chunk misc|live-a|live-b|simple-a|simple-b|mt-a|mt-b \
//     --model <model-id> --label <label> [--daily-call-budget 18] \
//     [--max-steps 6] [--max-steps-per-turn 4] [--dry-run]
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const loaders = require(path.join(ROOT, 'benchmarks/rivals/lib/loaders'));
const driver = require(path.join(ROOT, 'benchmarks/rivals/lib/rival_driver'));
const { MultiTurnDriver } = require(path.join(ROOT, 'benchmarks/rivals/lib/multi_turn_driver'));

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}
function flag(name) { return process.argv.indexOf('--' + name) >= 0; }

// --- Rival adapters -------------------------------------------------
// Each returns invoke(prompt, ctx) -> {text, modelCalls, ...}.
// Native rival tools are disabled/denied per plan §3/§5 so the BFCL
// functions are the only tools on offer. Keys come from the rival's
// own config/env files, never from this script's arguments or logs.

function runCli(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: (opts && opts.cwd) || ROOT, env: (opts && opts.env) || process.env });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(cmd + ' timed out')); }, (opts && opts.timeoutMs) || 600000);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(cmd + ' exited ' + code + ': ' + err.slice(-400)));
      else resolve(out);
    });
    if (opts && opts.stdin) child.stdin.end(opts.stdin); else child.stdin.end();
  });
}

const ADAPTERS = {
  hermes: {
    versionCmd: [path.join(process.env.HOME, '.local/bin/hermes'), ['--version']],
    invoke(model) {
      return async (prompt, ctx) => {
        const tmp = path.join(ROOT, 'benchmarks/results/.rival-prompt-' + process.pid + '.txt');
        fs.writeFileSync(tmp, prompt);
        try {
          const args = ['chat', '--oneshot', '--ignore-user-config', '--ignore-rules',
            '--provider', 'gemini', '--model', model, '--format', 'stream-json',
            '--query-file', tmp];
          if (ctx.sessionId) args.push('--resume', ctx.sessionId);
          const out = await runCli(path.join(process.env.HOME, '.local/bin/hermes'), args, { timeoutMs: 900000 });
          // stream-json: take the last assistant text + usage if present.
          let text = out, sessionId = ctx.sessionId, promptTokens = 0, completionTokens = 0;
          out.split(/\r?\n/).filter(Boolean).forEach((line) => {
            try {
              const ev = JSON.parse(line);
              if (ev.session_id) sessionId = ev.session_id;
              if (ev.type === 'assistant' && ev.text) text = ev.text;
              if (ev.usage) { promptTokens = ev.usage.prompt_tokens || promptTokens; completionTokens = ev.usage.completion_tokens || completionTokens; }
            } catch (e) { /* non-JSON line: keep raw text fallback */ }
          });
          return { text, modelCalls: 1, promptTokens, completionTokens, sessionId, modelsUsed: [model] };
        } finally { try { fs.unlinkSync(tmp); } catch (e) { /* ignore */ } }
      };
    }
  },
  opencode: {
    versionCmd: [path.join(process.env.HOME, '.opencode/bin/opencode'), ['--version']],
    invoke(model) {
      return async (prompt, ctx) => {
        const args = ['run', '--model', model, '--format', 'json'];
        if (ctx.sessionId) args.push('--session', ctx.sessionId);
        args.push(prompt);
        const out = await runCli(path.join(process.env.HOME, '.opencode/bin/opencode'), args, { timeoutMs: 900000 });
        let text = out, sessionId = ctx.sessionId, promptTokens = 0, completionTokens = 0;
        out.split(/\r?\n/).filter(Boolean).forEach((line) => {
          try {
            const ev = JSON.parse(line);
            if (ev.sessionID) sessionId = ev.sessionID;
            if (ev.type === 'text' && ev.part && ev.part.text) text = ev.part.text;
            if (ev.part && ev.part.tokens) { promptTokens = ev.part.tokens.input || promptTokens; completionTokens = ev.part.tokens.output || completionTokens; }
          } catch (e) { /* keep raw */ }
        });
        return { text, modelCalls: 1, promptTokens, completionTokens, sessionId, modelsUsed: [model] };
      };
    }
  },
  aider: {
    versionCmd: [path.join(process.env.HOME, '.local/bin/aider'), ['--version']],
    invoke(model) {
      return async (prompt) => {
        const tmp = path.join(ROOT, 'benchmarks/results/.rival-prompt-' + process.pid + '.txt');
        fs.writeFileSync(tmp, prompt);
        try {
          // Key via ~/.aider-gemini.env sourced by the shell wrapper;
          // never on the command line, never logged.
          const out = await runCli('/bin/sh', ['-c',
            'set -a; . "$HOME/.aider-gemini.env"; set +a; exec "$HOME/.local/bin/aider" ' +
            '--model ' + model + ' --chat-mode ask --no-auto-commits --yes-always --no-stream ' +
            '--message-file ' + tmp], { timeoutMs: 900000 });
          return { text: out, modelCalls: 1, promptTokens: 0, completionTokens: 0, sessionId: null, modelsUsed: [model] };
        } finally { try { fs.unlinkSync(tmp); } catch (e) { /* ignore */ } }
      };
    }
  }
};

// Mock rival for --dry-run: answers irrelevance tasks with plain
// text, everything else with a final. Proves plumbing + scoring +
// budget/resume without any model call. NOT a score.
function mockInvoke() {
  return async (prompt) => {
    if (/none of the provided functions is relevant/.test(prompt) && /Available functions:\n-/.test(prompt) === false) {
      return { text: 'No function fits.', modelCalls: 1, modelsUsed: ['mock'] };
    }
    return { text: '{"final": "mock answer"}', modelCalls: 1, modelsUsed: ['mock'] };
  };
}

async function main() {
  const rival = arg('rival', '');
  const chunk = arg('chunk', '');
  const model = arg('model', '');
  const label = (arg('label', '') || '').replace(/[^A-Za-z0-9.-]/g, '');
  const dry = flag('dry-run');
  const dailyBudget = Number(arg('daily-call-budget', '18')) || 18;
  const maxSteps = Number(arg('max-steps', '6')) || 6;
  const maxStepsPerTurn = Number(arg('max-steps-per-turn', '4')) || 4;

  if (!ADAPTERS[rival] || !driver.CHUNKS[chunk] || !label || (!dry && !model)) {
    console.log('Usage: node scripts/rivals-external.js --rival hermes|opencode|aider --chunk ' +
      Object.keys(driver.CHUNKS).join('|') + ' --model <id> --label <label> [--daily-call-budget 18] [--dry-run]');
    process.exitCode = 2;
    return;
  }

  const loaded = loaders.load('bfcl', 40, { spread: true });
  if (loaded.status !== 'ready') {
    console.log('BLOCKED — no score recorded.\n' + loaded.reason);
    process.exitCode = 2;
    return;
  }
  const tasks = driver.chunkTasks(loaded.tasks, chunk);
  console.log('Rival ' + rival + ' chunk ' + chunk + ': ' + tasks.length + ' tasks' + (dry ? ' (DRY RUN — mock rival, no model calls, nothing written)' : ''));

  const resultsDir = path.join(ROOT, 'benchmarks/results');
  const stateFile = path.join(resultsDir, '.rival-state-' + label + '.json');
  let state = { label, rival, chunk, model: dry ? 'mock' : model, done: {}, callsUsedTotal: 0 };
  if (!dry && fs.existsSync(stateFile)) {
    state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    console.log('Resuming: ' + Object.keys(state.done).length + ' task(s) already done, ' + state.callsUsedTotal + ' calls used so far.');
  }

  const invoke = dry ? mockInvoke() : ADAPTERS[rival].invoke(model);
  const budget = { remaining: dailyBudget };
  const results = [];

  for (const task of tasks) {
    if (state.done[task.id]) { results.push(state.done[task.id]); continue; }
    if (task.supported === false) {
      const r = { id: task.id, pass: null, skipped: true, ms: 0, detail: 'skipped: ' + (task.unsupportedReason || 'unsupported'), modelCalls: 0, promptTokens: 0, completionTokens: 0, modelsUsed: [], steps: [], formatErrors: 0 };
      results.push(r); state.done[task.id] = r;
      console.log('SKIP  ' + task.id);
      continue;
    }
    if (budget.remaining <= 0) {
      console.log('BUDGET STOP — daily budget of ' + dailyBudget + ' calls reached; chunk incomplete, resume tomorrow with the same label.');
      break;
    }
    let sim = null;
    let execCalls;
    if (task.multiTurn) {
      sim = await MultiTurnDriver.create(task.initialConfig, task.involvedClasses, task.id, task.longContext);
      if (!sim) {
        const r = { id: task.id, pass: null, skipped: true, ms: 0, detail: 'skipped: multi-turn simulator unavailable', modelCalls: 0, promptTokens: 0, completionTokens: 0, modelsUsed: [], steps: [], formatErrors: 0 };
        results.push(r); state.done[task.id] = r;
        console.log('SKIP  ' + task.id + '  (simulator unavailable)');
        continue;
      }
      execCalls = async (calls) => {
        const callStrs = calls.map((c) => loaders.formatBfclCall(c.tool, c.args));
        const res = await sim.execCalls(callStrs);
        return calls.map((c, i) => ({ tool: c.tool, result: res[i] != null ? String(res[i]) : '' }));
      };
    }
    const start = process.hrtime.bigint();
    let outcome;
    try {
      outcome = await driver.runTaskWithRival(task, invoke, { maxSteps, maxStepsPerTurn, budget, execCalls });
    } finally { if (sim) sim.close(); }
    const ms = Math.round(Number(process.hrtime.bigint() - start) / 1e6 * 10) / 10;
    state.callsUsedTotal += outcome.modelCalls;
    if (outcome.budgetExhausted && !outcome.steps.length && outcome.finalAnswer == null) {
      console.log('BUDGET STOP mid-task ' + task.id + ' — task not recorded, resumes tomorrow.');
      break;
    }
    const scored = driver.scoreOutcome(task, outcome);
    const r = {
      id: task.id, pass: scored.deferred ? null : scored.pass, skipped: !!scored.deferred, ms,
      detail: scored.detail, modelCalls: outcome.modelCalls,
      promptTokens: outcome.promptTokens, completionTokens: outcome.completionTokens,
      modelsUsed: outcome.modelsUsed, formatErrors: outcome.formatErrors,
      steps: outcome.steps.map((s) => ({ tool: s.tool, args: s.args, ok: s.ok }))
    };
    results.push(r); state.done[task.id] = r;
    console.log((r.skipped ? 'SKIP' : r.pass ? 'PASS' : 'FAIL') + '  ' + task.id + '  (' + ms + 'ms, ' + outcome.modelCalls + ' calls, ' + outcome.formatErrors + ' format errors)  ' + scored.detail);
    if (!dry) fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  }

  const complete = tasks.every((t) => state.done[t.id]);
  const passed = results.filter((r) => r.pass === true).length;
  const skipped = results.filter((r) => r.skipped).length;
  console.log('\n' + rival + ' ' + chunk + ': ' + passed + '/' + (results.length - skipped) + ' passed (' + skipped + ' skipped), ' +
    results.reduce((n, r) => n + r.modelCalls, 0) + ' model calls this chunk' + (complete ? '' : ' — INCOMPLETE, no score file written'));

  if (dry) { console.log('Dry run complete: pipeline + scoring proven, nothing written.'); return; }
  if (!complete) { fs.writeFileSync(stateFile, JSON.stringify(state, null, 2)); return; }

  const date = new Date().toISOString().slice(0, 10);
  const report = {
    rival, label, chunk, benchmark: 'bfcl', benchmarkVersion: 'v4',
    harness: 'benchmarks/rivals rival driver (adapter: JSON-text emission, native rival tools disabled; same tasks/prompts/scorers/caps as DevDeck leg)',
    model: { provider: rival, id: model },
    modelsUsed: Array.from(new Set(results.flatMap((r) => r.modelsUsed || []))),
    date, maxSteps, maxStepsPerTurn, dailyCallBudget: dailyBudget,
    total: results.length, passed, skipped, failed: results.length - passed - skipped,
    score: passed + '/' + (results.length - skipped) + ' (' + skipped + ' skipped)',
    totalModelCalls: results.reduce((n, r) => n + r.modelCalls, 0),
    totalPromptTokens: results.reduce((n, r) => n + r.promptTokens, 0),
    totalCompletionTokens: results.reduce((n, r) => n + r.completionTokens, 0),
    totalFormatErrors: results.reduce((n, r) => n + (r.formatErrors || 0), 0),
    tasks: results
  };
  const file = path.join(resultsDir, 'rivals-' + date + '-' + label + '.json');
  fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
  try { fs.unlinkSync(stateFile); } catch (e) { /* ignore */ }
  console.log('Results written to ' + path.relative(ROOT, file));
}

main().catch((err) => { console.error(err && err.stack || err); process.exitCode = 1; });

// Rival head-to-head driver core — benchmarks/rivals/lib/rival_driver.js
//
// Presents the same BFCL 40-task spread to external rival agents
// (Hermes / OpenCode / Aider) that DevDeck's own leg ran, per
// ~/workspace/proactivity/rival-headtohead-plan.md. Rivals emit calls
// as JSON text; this module builds the identical prompt for every
// rival, parses emitted calls, enforces step caps and the daily call
// budget, and scores through the EXISTING scorers (scorers.js —
// untouched). The rival invocation itself is injected (`invoke`), so
// the whole pipeline is testable quota-free with a mock rival.
//
// Fairness notes (plan §7): adapter, not native tools — rival native
// tool surfaces are disabled by the CLI adapters in
// scripts/rivals-external.js; format failures are counted separately
// from reasoning failures in every result.
'use strict';

const scorers = require('./scorers');

// Chunk schedule (plan §4): category prefixes per quota day.
const CHUNKS = {
  'misc': ['irrelevance', 'memory', 'web_search'],
  'live-a': ['live_simple', 'live_multiple', 'live_parallel'],
  'live-b': ['live_parallel_multiple', 'live_irrelevance', 'live_relevance'],
  'simple-a': ['simple_python', 'simple_java', 'simple_javascript'],
  'simple-b': ['multiple', 'parallel', 'parallel_multiple'],
  'mt-a': ['multi_turn_base', 'multi_turn_long_context'],
  'mt-b': ['multi_turn_miss_func', 'multi_turn_miss_param']
};

function chunkTasks(tasks, chunk) {
  const prefixes = CHUNKS[chunk];
  if (!prefixes) throw new Error('unknown chunk "' + chunk + '" (known: ' + Object.keys(CHUNKS).join(', ') + ')');
  // Exact category match, not prefix: 'parallel' must not swallow
  // 'parallel_multiple' (it has its own slot in simple-b) and
  // 'live_parallel' must not swallow 'live_parallel_multiple'.
  return tasks.filter((t) => prefixes.indexOf(t.category) >= 0);
}

// The one prompt template every rival gets. Same instruction content
// DevDeck's loop gives its model (explicit args incl. optional ones,
// irrelevance = answer directly), adapted to JSON-text emission
// because rival native tool surfaces are disabled for this leg.
function buildPrompt(taskText, schemas) {
  const lines = [
    'You are being evaluated on function calling. Use only the functions listed below.',
    'To call functions, reply with one JSON object per line: {"tool": "<function name>", "args": {...}}',
    'You may emit several call lines in one reply. Pass every argument the request specifies or implies, including optional ones — do not omit an argument just because it has a default.',
    'When you have the final answer, reply with exactly one JSON object: {"final": "<your answer>"}',
    'If none of the provided functions is relevant to the request, simply answer the question directly in plain text without calling any function. Do not invent a function or call a function that does not fit.',
    '',
    'Available functions:'
  ];
  (schemas || []).forEach((s) => {
    lines.push('- ' + s.name + ': ' + (s.description || ''));
    lines.push('  parameters: ' + JSON.stringify(s.parameters || { type: 'object', properties: {} }));
  });
  lines.push('', 'Request: ' + taskText);
  return lines.join('\n');
}

function buildFeedback(results) {
  // results: [{tool, result}] from the simulator/executor.
  const lines = results.map((r) => 'Result of ' + r.tool + ': ' + (typeof r.result === 'string' ? r.result : JSON.stringify(r.result)));
  lines.push('Continue: emit more {"tool": ...} call lines, or {"final": "<your answer>"} when done.');
  return lines.join('\n');
}

// Parse a rival reply into emitted calls + optional final answer.
// Tolerant of code fences and surrounding prose (rivals are chat
// agents, not raw models), strict about what counts: only JSON
// objects with a string "tool" are calls; a {"final": ...} object
// ends the task. Unparseable JSON-ish lines are format errors —
// counted, never silently treated as calls or as a final answer.
function parseEmittedCalls(text) {
  const calls = [];
  let final = null;
  let formatErrors = 0;
  const raw = String(text == null ? '' : text).replace(/```(?:json)?/g, '');
  // Scan for balanced {...} objects.
  let i = 0;
  while (i < raw.length) {
    const start = raw.indexOf('{', i);
    if (start < 0) break;
    let depth = 0, inStr = false, esc = false, end = -1;
    for (let j = start; j < raw.length; j++) {
      const ch = raw[j];
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') inStr = !inStr;
      if (inStr) continue;
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { end = j; break; } }
    }
    if (end < 0) { formatErrors++; break; }
    const slice = raw.slice(start, end + 1);
    let obj = null;
    try { obj = JSON.parse(slice); } catch (e) { /* not JSON */ }
    if (obj && typeof obj.tool === 'string') {
      calls.push({ tool: obj.tool, args: (obj.args && typeof obj.args === 'object') ? obj.args : {} });
    } else if (obj && obj.final != null) {
      final = String(obj.final);
    } else if (slice.indexOf('"tool"') >= 0 || slice.indexOf('"final"') >= 0) {
      formatErrors++;
    }
    i = end + 1;
  }
  if (final == null && !calls.length) {
    // Plain-text reply with no calls = final answer (irrelevance
    // behaviour), unless it was clearly a broken call attempt.
    const trimmed = raw.trim();
    if (trimmed && formatErrors === 0) final = trimmed;
  }
  return { calls, final, formatErrors };
}

// Score exactly as scripts/rivals-run.js scoreTask does for BFCL.
function scoreOutcome(task, outcome) {
  if (outcome.error) return { pass: false, detail: 'agent error: ' + outcome.error };
  if (task.multiTurn) return scorers.scoreMultiTurn(outcome.stepsByTurn, task.expectedTurns);
  if ((task.kind === 'memory' || task.kind === 'web_search') && task.expected && Array.isArray(task.expected.answers)) {
    return scorers.scoreFreeText(outcome.finalAnswer, task.expected.answers);
  }
  return scorers.scoreBfcl(outcome.steps, task.expected);
}

// Run one task against an injected rival invocation.
// invoke(prompt, ctx) -> { text, modelCalls, promptTokens,
//   completionTokens, sessionId, modelsUsed }
// opts: { maxSteps (single-turn cap, default 6),
//         maxStepsPerTurn (default 4),
//         execCalls(calls) -> [{tool, result}] simulator feedback
//           (multi-turn; optional for single-turn),
//         budget: { remaining } shared daily budget object —
//           decremented per model call; task stops cleanly with
//           budgetExhausted when it would exceed. }
async function runTaskWithRival(task, invoke, opts) {
  const o = opts || {};
  const maxSteps = o.maxSteps || 6;
  const maxStepsPerTurn = o.maxStepsPerTurn || 4;
  const budget = o.budget || null;
  const outcome = {
    finalAnswer: null, steps: [], stepsByTurn: [], modelCalls: 0,
    promptTokens: 0, completionTokens: 0, formatErrors: 0,
    modelsUsed: [], error: null, budgetExhausted: false, sessionId: null
  };

  async function callRival(prompt, ctx) {
    if (budget && budget.remaining <= 0) { outcome.budgetExhausted = true; return null; }
    const r = await invoke(prompt, Object.assign({ sessionId: outcome.sessionId }, ctx));
    const calls = Math.max(1, Number(r && r.modelCalls) || 1);
    outcome.modelCalls += calls;
    if (budget) budget.remaining -= calls;
    outcome.promptTokens += Number(r && r.promptTokens) || 0;
    outcome.completionTokens += Number(r && r.completionTokens) || 0;
    if (r && r.sessionId) outcome.sessionId = r.sessionId;
    (r && r.modelsUsed || []).forEach((m) => { if (outcome.modelsUsed.indexOf(m) < 0) outcome.modelsUsed.push(m); });
    return r;
  }

  // One turn: prompt -> emitted calls -> feedback -> ... until final
  // answer, no calls, or the step cap. Returns steps for the turn.
  async function runTurn(promptText, schemas, cap, turnIndex) {
    const turnSteps = [];
    let prompt = buildPrompt(promptText, schemas);
    for (let step = 0; step < cap; step++) {
      const r = await callRival(prompt, { task, turn: turnIndex, step });
      if (!r) return turnSteps; // budget exhausted
      const parsed = parseEmittedCalls(r.text);
      outcome.formatErrors += parsed.formatErrors;
      if (!parsed.calls.length) {
        outcome.finalAnswer = parsed.final;
        return turnSteps;
      }
      parsed.calls.forEach((c) => {
        const s = { tool: c.tool, args: c.args, ok: true };
        turnSteps.push(s);
        outcome.steps.push(s);
      });
      if (parsed.final != null) { outcome.finalAnswer = parsed.final; return turnSteps; }
      if (step === cap - 1) break;
      let feedback;
      if (typeof o.execCalls === 'function') {
        const results = await o.execCalls(parsed.calls);
        feedback = buildFeedback(results);
      } else {
        // Single-turn BFCL tasks have no live environment in
        // DevDeck's leg either (executor records the call); tell
        // the rival the calls were recorded and ask for the final.
        feedback = 'Your call(s) were recorded: ' + parsed.calls.map((c) => c.tool).join(', ') +
          '. If the task is complete, reply {"final": "<your answer>"}. Otherwise emit more call lines.';
      }
      prompt = feedback;
    }
    return turnSteps;
  }

  try {
    if (task.multiTurn) {
      for (let t = 0; t < task.turns.length; t++) {
        const userText = task.turns[t].filter((m) => m.role === 'user').map((m) => m.content).join('\n');
        const steps = await runTurn(userText, task.turnSchemas[t] || [], maxStepsPerTurn, t);
        outcome.stepsByTurn.push(steps);
        if (outcome.budgetExhausted) break;
        outcome.finalAnswer = null; // per-turn final is not the task final
      }
    } else {
      let promptText = task.prompt;
      if (Array.isArray(task.prereqTurns) && task.prereqTurns.length) {
        promptText = 'The conversation below is your memory of past interactions with this user. Answer the new question from it.\n' +
          task.prereqTurns.map((m) => m.role + ': ' + m.content).join('\n') + '\n\n' + task.prompt;
      }
      await runTurn(promptText, task.functionSchemas || [], maxSteps, 0);
    }
  } catch (err) {
    outcome.error = String(err && err.message ? err.message : err);
  }
  return outcome;
}

module.exports = { CHUNKS, chunkTasks, buildPrompt, buildFeedback, parseEmittedCalls, scoreOutcome, runTaskWithRival };

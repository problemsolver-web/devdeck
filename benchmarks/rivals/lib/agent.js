// DevDeck rivals harness — agent loop (benchmarks/rivals/lib/agent.js).
//
// 1.3.0: this file no longer contains its own loop. The loop is the
// SHIPPED native loop, src/agent-loop.js (DevDeckAgentLoop), and this
// file is now a thin harness adapter around it: it builds the task's
// schemas and messages, supplies the model client as `chat` and the
// DevDeck Executor / BFCL simulator as `execute`, and scores the
// loop's steps. A score from this harness is therefore "DevDeck's
// tool layer + this model + DevDeck's own shipped loop" — the loop
// under test is the product's loop, not a benchmark-only one.
//
// What stays harness-specific here (and is NOT in the shipped loop):
//   - BFCL-style tasks bring their own function schemas (arbitrary
//     function names, not DevDeck tools). The model call is scored,
//     not executed: the call is recorded and the model gets a note
//     back. Such steps are marked scoredOnly.
//   - web_search tasks execute the search functions for real
//     (best-effort DuckDuckGo backend, never invented results).
//   - multi-turn tasks run one loop per turn against the official
//     BFCL Python simulator (options.multiTurnDriver).
//
// Multi-turn history-order fix (1.3.0 — found while investigating
// the 0/8 multi-turn score): the 1.2.0 loop appended each turn's
// user messages to the history AFTER the assistant's replies to
// them, so later turns saw the conversation out of order — the
// assistant's replies appeared before the user message they
// answered. A 3B model shown a scrambled conversation cannot tell
// which turn it is in, which matches the observed failures (turn 1:
// "expected no call, model called cd, find, mkdir, cd, echo, cd,
// rm, ls, cd" — nine calls, as if re-doing turn 0). The turn's
// messages now go into history FIRST, and the loop returns the full
// conversation so history is carried forward in chronological order.
// Whether this was the whole 0/8 or only part of it is measured by
// the 1.3.0 re-run, not assumed here.
//
// The raw-model control (benchmarks/rivals/lib/raw_control.js) does
// NOT use this loop or the shipped one: it is the control, so it
// keeps its own minimal loop with a neutral prompt and no DevDeck
// layer. Changing that would destroy the comparison.
//
// Two calling modes (unchanged from 1.2.0):
//   - 'function-calling': native tool_calls (OpenAI-compatible).
//   - 'json': the model replies with one JSON object
//     {"tool": "<tool id>", "args": {...}} or {"final": "<answer>"}.
'use strict';

const modelClient = require('./model');
const tools = require('../../../src/tools');
const agentLoop = require('../../../src/agent-loop');
const { formatBfclCall } = require('./loaders');
const webSearch = require('./web_search');

const runAgentLoop = agentLoop.runAgentLoop;
const FC_SYSTEM = agentLoop.FC_SYSTEM;
const JSON_SYSTEM = agentLoop.JSON_SYSTEM;

// Retries for transient model-server errors are inside the shipped
// loop (chatWithRetries); the count is returned in `retries`.

function toolSchemas(toolIds) {
  return (toolIds || []).map((id) => {
    const t = tools.get(id);
    if (!t) throw new Error('Unknown tool in agent tool list: ' + id);
    const properties = {};
    const required = [];
    for (const a of t.args || []) {
      properties[a.name] = { type: a.type === 'number' ? 'number' : a.type === 'object' ? 'object' : 'string', description: a.description || '' };
      if (a.required) required.push(a.name);
    }
    return { id: t.id, name: t.id, description: t.description, parameters: { type: 'object', properties, required } };
  });
}

// BFCL function descriptions carry identical boilerplate on every
// function: "This tool belongs to the X category. It provides
// functions to Y. Tool description: <real description>".
// The category sentence is zero information, but the purpose clause
// ("It provides functions to search the web...") is the most
// informative part of the description. 1.4.0 measured that cutting
// it flips the 3B model from calling search_engine_query to
// answering "NO tool" on web_search_0 (see docs/BENCHMARKS.md).
// So strip ONLY the category sentence and the "Tool description: "
// marker, and keep the purpose clause + real description.
function stripBfclBoilerplate(description) {
  const d = String(description || '');
  return d
    .replace(/^This tool belongs to the [^.]*\. /, '')
    .replace('Tool description: ', '');
}

// BFCL-style tasks bring their own function schemas (arbitrary
// function names, not DevDeck tools). The model call is scored, not
// executed: the call is recorded and the model gets a note back.
// That is the whole point of BFCL as a control — it measures the
// model's function-calling, and DevDeck's layer is the prompt +
// schemas. Such steps are marked scoredOnly.
function taskSchemas(task, options) {
  if (task.functionSchemas && task.functionSchemas.length) {
    const strip = options && options.stripBoilerplate === true;
    return task.functionSchemas.map((f) => ({ id: f.name, name: f.name, description: strip ? stripBfclBoilerplate(f.description) : String(f.description || ''), parameters: f.parameters || { type: 'object', properties: {} } }));
  }
  return toolSchemas(task.tools || []);
}

// Web-search execution: BFCL's WebSearchAPI functions are executed
// for real (best-effort) instead of merely recorded — search via
// DuckDuckGo Lite, fetch via plain HTTP. A failed search is reported
// to the model as a failure, never invented. Returns the step record.
async function executeWebSearchCall(name, args, options) {
  const fetchFn = (options && options.fetchFn) || undefined;
  if (name === 'search_engine_query') {
    const out = await webSearch.search(args.keywords, args.max_results, fetchFn);
    if (!out.ok) return { tool: name, args, ok: false, result: { error: out.error }, executed: true };
    return { tool: name, args, ok: true, result: { results: out.results }, executed: true };
  }
  if (name === 'fetch_url_content') {
    const out = await webSearch.fetchUrl(args.url, fetchFn);
    if (!out.ok) return { tool: name, args, ok: false, result: { error: out.error }, executed: true };
    return { tool: name, args, ok: true, result: { content: out.text, url: out.url }, executed: true };
  }
  return null;
}

// The shipped loop's execute adapter for a single-turn task:
// web-search functions execute for real; BFCL functions (not
// DevDeck tools) are recorded for scoring only; DevDeck tools run
// through the real Executor (policy, approvals, redaction,
// checkpoints — the same pipeline the app uses).
function makeExecute(executor, task, opts) {
  return async function execute(name, args) {
    if (task.kind === 'web_search') {
      const ws = await executeWebSearchCall(name, args, opts);
      if (ws) return { ok: ws.ok, data: ws.ok ? ws.result : undefined, error: ws.ok ? undefined : ws.result.error, executed: true };
    }
    if (!tools.get(name)) {
      return { ok: true, data: { note: 'function call recorded for scoring; not executed (not a DevDeck tool)' }, scoredOnly: true, executed: false };
    }
    const result = await executor.execute(name, args);
    return { ok: result.ok, data: result.ok ? result.data : undefined, error: result.ok ? undefined : result.error };
  };
}

// Runs one task through the SHIPPED agent loop.
// task: { id, prompt, tools: [ids], maxSteps?, mode? }
// Returns { finalAnswer, steps, messages, modelCalls,
//           promptTokens, completionTokens, costUsd, retries, error,
//           interventions, breakerTripped, compactedCount }
// Multi-turn tasks (task.multiTurn) run through runMultiTurnTask;
// memory tasks (task.prereqTurns) seed the conversation first.
async function runTask(cfg, executor, task, options) {
  const opts = options || {};
  if (task.multiTurn) return runMultiTurnTask(cfg, executor, task, opts);
  // Guard: a task with no prompt serializes the user message with no
  // content key, and Ollama rejects it with 400 "invalid message
  // content type: <nil>" (2026-11-29: DevDeck Bench tasks carry
  // `goal`, not `prompt`, and the runner passed them through
  // unmapped — every agent task failed that way while stub runs
  // passed, because the stub ignores message content). Fail here
  // with a readable error instead of a cryptic server 400, and
  // never make a model call.
  if (typeof task.prompt !== 'string' || !task.prompt.trim()) {
    return { finalAnswer: null, steps: [], modelCalls: 0, promptTokens: 0, completionTokens: 0, costUsd: 0, retries: 0, error: 'task.prompt is missing or empty (task ' + (task.id || '?') + ')' };
  }
  const mode = opts.mode || task.mode || 'function-calling';
  const maxSteps = opts.maxSteps || task.maxSteps || 15;
  const schemas = taskSchemas(task, opts);
  const initialMessages = [];
  // Memory tasks: the prerequisite conversation is the model's memory
  // of past interactions (official BFCL seeds it the same way). It is
  // fed as history before the scored question.
  if (Array.isArray(task.prereqTurns) && task.prereqTurns.length) {
    initialMessages.push({ role: 'system', content: 'The conversation below is your memory of past interactions with this user. Answer the new question from it.' });
    for (const m of task.prereqTurns) initialMessages.push({ role: m.role || 'user', content: m.content });
  }
  initialMessages.push({ role: 'user', content: task.prompt });
  return runAgentLoop({
    chat: function (messages, toolsForCall) { return modelClient.chat(cfg, messages, toolsForCall, { temperature: 0 }); },
    execute: makeExecute(executor, task, opts),
    tools: schemas,
    messages: initialMessages,
    mode: mode,
    maxSteps: maxSteps,
    retryDelays: opts.retryDelays,
    toolResultChars: opts.toolResultChars,
    compactThresholdChars: opts.compactThresholdChars,
    compactKeepChars: opts.compactKeepChars,
    compressSchemas: opts.compressSchemas,
    planMode: opts.planMode,
    verifyDeliverable: opts.verifyDeliverable,
    planMaxSteps: opts.planMaxSteps,
    onStep: opts.onStep
  });
}

// Multi-turn loop (BFCL multi-turn categories), one shipped-loop
// run per turn.
//
// The recorded conversation has N turns. Each turn: the model is
// shown that turn's user message(s) plus all history so far, with
// ONLY that turn's function docs (excluded_function removed from
// every turn, missed_function[turn] removed from that turn —
// exactly as BFCL's own test-case preparation does). The model may
// make several calls within a turn; each call is executed for real
// against the official BFCL simulator (options.multiTurnDriver —
// the Python process from lib/multi_turn_driver.js) and the
// simulator's result is fed back, so later turns see the state the
// earlier calls produced. A turn ends when the model replies with
// text and no tool calls, or when maxStepsPerTurn is hit.
// Returns the runTask shape plus stepsByTurn (one step list per
// recorded turn) for scoreMultiTurn.
async function runMultiTurnTask(cfg, executor, task, options) {
  const opts = options || {};
  const mode = opts.mode || task.mode || 'function-calling';
  const maxStepsPerTurn = opts.maxStepsPerTurn || 8;
  const driver = opts.multiTurnDriver;
  if (!driver) {
    return { finalAnswer: null, steps: [], stepsByTurn: [], modelCalls: 0, promptTokens: 0, completionTokens: 0, costUsd: 0, retries: 0, error: 'multi-turn simulator unavailable (bfcl_eval Python package not found); task cannot run, only skip' };
  }
  const steps = [];
  const stepsByTurn = [];
  let promptTokens = 0;
  let completionTokens = 0;
  let costUsd = 0;
  let modelCalls = 0;
  let retries = 0;
  let finalAnswer = null;
  const history = [];

  for (let turn = 0; turn < task.turns.length; turn++) {
    const turnSchemas = (task.turnSchemas && task.turnSchemas[turn]) || task.functionSchemas || [];
    let turnMessages = task.turns[turn] || [];
    // 1.4.0 mitigation (a): per-turn nudge — tell the model to make
    // ALL the calls the turn needs before answering. The observed
    // 0/8 failure mode is under-calling (2 calls where 3 expected),
    // and the loop otherwise accepts the first text reply as the
    // turn ending. Off by default; enabled with
    // --multi-turn-nudge in the runner.
    if (opts.multiTurnNudge) {
      turnMessages = turnMessages.concat([{
        role: 'user',
        content: 'For this turn, make ALL the tool calls the turn needs before you reply — do not end the turn while actions remain. When you have made all the calls, reply with your final answer.'
      }]);
    }
    // HISTORY ORDER (1.3.0 fix): this turn's user messages go into
    // history FIRST — before the assistant's replies to them. The
    // 1.2.0 loop appended them after the turn, so the next turn saw
    // assistant replies before the user message they answered.
    for (const m of turnMessages) history.push({ role: m.role || 'user', content: m.content });
    const turnSteps = [];
    stepsByTurn.push(turnSteps);
    const out = await runAgentLoop({
      chat: function (messages, toolsForCall) { return modelClient.chat(cfg, messages, toolsForCall, { temperature: 0 }); },
      execute: async function executeTurnCall(name, args) {
        const callStr = formatBfclCall(name, args);
        let resultText;
        let ok = true;
        try {
          const results = await driver.execCalls([callStr]);
          resultText = results[0] != null ? String(results[0]) : '';
        } catch (err) {
          ok = false;
          resultText = 'simulator error: ' + err.message;
        }
        return { ok: ok, data: resultText, error: ok ? undefined : resultText };
      },
      tools: turnSchemas.map(function (s) { return { id: s.name, name: s.name, description: s.description, parameters: s.parameters }; }),
      messages: history,
      mode: mode,
      maxSteps: maxStepsPerTurn,
      retryDelays: opts.retryDelays,
      toolResultChars: opts.toolResultChars,
      compactThresholdChars: opts.compactThresholdChars,
      compactKeepChars: opts.compactKeepChars,
      compressSchemas: opts.compressSchemas,
      onStep: opts.onStep
    });
    modelCalls += out.modelCalls;
    promptTokens += out.promptTokens;
    completionTokens += out.completionTokens;
    if (out.costUsd != null) costUsd += out.costUsd;
    retries += out.retries || 0;
    for (const s of out.steps) { s.turn = turn; steps.push(s); turnSteps.push(s); }
    if (out.error) {
      // Preserve the 1.2.0 error wording for the step-cap case; any
      // other loop error (model failure, circuit breaker) passes
      // through as-is — it is the reason the turn did not finish.
      const isMaxSteps = out.error.indexOf('max steps') === 0;
      return {
        finalAnswer: finalAnswer, steps: steps, stepsByTurn: stepsByTurn,
        modelCalls: modelCalls, promptTokens: promptTokens, completionTokens: completionTokens,
        costUsd: costUsd, retries: retries,
        error: isMaxSteps
          ? 'max steps per turn (' + maxStepsPerTurn + ') reached in turn ' + turn + ' without the model finishing the turn'
          : out.error
      };
    }
    finalAnswer = out.finalAnswer;
    // 1.4.0 mitigation (c): turn-end re-prompt. The model ends a
    // turn the moment it replies with text, even when it made fewer
    // calls than the turn needed. When the turn made at least one
    // call, ask once whether more is needed — one extra model call
    // per turn, one round only. A turn with zero calls is NOT
    // re-prompted: turns that genuinely need no call (e.g. a
    // missed-function turn) must not be pushed into hallucinating
    // one. The re-prompt never sees the ground truth — it only
    // knows how many calls the turn made. Off by default; enabled
    // with --multi-turn-reprompt in the runner.
    if (opts.multiTurnRepPrompt && turnSteps.length > 0) {
      // Carry the conversation forward first, so the re-prompt
      // round sees the full transcript in order.
      history.length = 0;
      for (const m of out.messages.slice(1)) history.push(m);
      history.push({
        role: 'user',
        content: 'You ended this turn after ' + turnSteps.length + ' tool call(s). Review the turn once more: if anything is still needed, make those calls now. If the turn is truly complete, reply with exactly: DONE'
      });
      const out2 = await runAgentLoop({
        chat: function (messages, toolsForCall) { return modelClient.chat(cfg, messages, toolsForCall, { temperature: 0 }); },
        execute: async function executeTurnCall2(name, args) {
          const callStr = formatBfclCall(name, args);
          let resultText;
          let ok = true;
          try {
            const results = await driver.execCalls([callStr]);
            resultText = results[0] != null ? String(results[0]) : '';
          } catch (err) {
            ok = false;
            resultText = 'simulator error: ' + err.message;
          }
          return { ok: ok, data: resultText, error: ok ? undefined : resultText };
        },
        tools: turnSchemas.map(function (s) { return { id: s.name, name: s.name, description: s.description, parameters: s.parameters }; }),
        messages: history,
        mode: mode,
        maxSteps: opts.multiTurnRepPromptSteps || 4,
        retryDelays: opts.retryDelays,
        toolResultChars: opts.toolResultChars,
        compactThresholdChars: opts.compactThresholdChars,
        compactKeepChars: opts.compactKeepChars,
        compressSchemas: opts.compressSchemas,
        onStep: opts.onStep
      });
      modelCalls += out2.modelCalls;
      promptTokens += out2.promptTokens;
      completionTokens += out2.completionTokens;
      if (out2.costUsd != null) costUsd += out2.costUsd;
      retries += out2.retries || 0;
      for (const s of out2.steps) { s.turn = turn; steps.push(s); turnSteps.push(s); }
      if (!out2.error) {
        const done = typeof out2.finalAnswer === 'string' && out2.finalAnswer.trim().toUpperCase() === 'DONE';
        if (!done) finalAnswer = out2.finalAnswer;
      }
      // The re-prompt round's transcript (minus its system prompt)
      // becomes the history for the next turn.
      history.length = 0;
      for (const m of out2.messages.slice(1)) history.push(m);
    } else {
      // Carry the conversation forward in chronological order: the
      // loop returns the full transcript (system first); drop the
      // system — each turn rebuilds its own — and keep the rest.
      history.length = 0;
      for (const m of out.messages.slice(1)) history.push(m);
    }
  }
  return { finalAnswer: finalAnswer, steps: steps, stepsByTurn: stepsByTurn, modelCalls: modelCalls, promptTokens: promptTokens, completionTokens: completionTokens, costUsd: costUsd, retries: retries, error: null };
}

module.exports = { runTask, runMultiTurnTask, toolSchemas, taskSchemas, stripBfclBoilerplate, JSON_SYSTEM, FC_SYSTEM };

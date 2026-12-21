// DevDeck rivals harness — raw-model control (benchmarks/rivals/lib/raw_control.js).
//
// The control answers: does DevDeck's harness help or hurt vs the raw
// model on the same tasks? Same model, same function schemas, same
// scoring — but NONE of DevDeck's layer:
//
//   - neutral system prompt instead of DevDeck's "You are Deck..." prompt
//     (no persona, no tool-list format, no DevDeck wording);
//   - NO Executor: no DevDeck tool validation, policy/approvals,
//     injection scan, redaction, or checkpoints;
//   - NO DevDeck feedback text: a recorded call is acknowledged with a
//     plain "Recorded." instead of DevDeck's scoring note;
//   - NO execution of anything: every emitted call is recorded for
//     scoring only, exactly like the harness treats BFCL calls.
//
// What differs, stated precisely (so the two numbers are comparable
// honestly): the system prompt, the tool-result feedback text, and the
// absence of DevDeck's pipeline. The model, temperature (0), function
// schemas, max steps (15), and scorer are identical.
//
// Scope: single-turn BFCL-style tasks only. Multi-turn tasks need the
// official BFCL simulator (an execution environment), and memory /
// web_search tasks need real execution to produce an answer — the
// control cannot run those, so rivals-run.js skips them with a reason
// instead of scoring them. The control score is therefore computed
// over the single-turn subset, and the harness score over the SAME
// subset must be quoted next to it for a fair comparison.
'use strict';

const modelClient = require('./model');
const { toolSchemas } = require('./agent');

const RAW_FC_SYSTEM = 'You are a helpful assistant with access to functions. '
  + 'Use the functions provided to complete the user\'s request. '
  + 'When you have the final answer, reply with it as plain text and call no further functions.';

const RAW_JSON_SYSTEM = 'You are a helpful assistant with access to functions. '
  + 'To use a function, reply with exactly one JSON object: {"tool": "<function name>", "args": {...}}. '
  + 'Use only the function names listed below. When you have the final answer, reply with exactly one JSON object: {"final": "<your answer>"}. '
  + 'Do not add any other text.';

function rawSchemas(task) {
  if (task.functionSchemas && task.functionSchemas.length) {
    return task.functionSchemas.map((f) => ({ id: f.name, name: f.name, description: f.description || '', parameters: f.parameters || { type: 'object', properties: {} } }));
  }
  return toolSchemas(task.tools || []);
}

// Runs one single-turn task with the raw model only.
// Returns the runTask shape: { finalAnswer, steps, modelCalls,
// promptTokens, completionTokens, costUsd, error }.
async function runRawTask(cfg, task, options) {
  const opts = options || {};
  const mode = opts.mode || task.mode || 'function-calling';
  const maxSteps = opts.maxSteps || task.maxSteps || 15;
  const schemas = rawSchemas(task);
  const system = (mode === 'json' ? RAW_JSON_SYSTEM : RAW_FC_SYSTEM)
    + '\n\nAvailable functions:\n' + schemas.map((s) => '- ' + s.id + ': ' + s.description).join('\n');
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: task.prompt }
  ];
  const steps = [];
  let promptTokens = 0;
  let completionTokens = 0;
  let costUsd = 0;
  let modelCalls = 0;

  for (let i = 0; i < maxSteps; i++) {
    let reply;
    try {
      reply = await modelClient.chat(cfg, messages, mode === 'function-calling' ? schemas : null, { temperature: 0 });
    } catch (err) {
      return { finalAnswer: null, steps, modelCalls, promptTokens, completionTokens, costUsd, error: 'model call failed: ' + err.message };
    }
    modelCalls++;
    promptTokens += reply.usage.promptTokens;
    completionTokens += reply.usage.completionTokens;
    if (reply.costUsd != null) costUsd += reply.costUsd;

    if (mode === 'function-calling') {
      if (reply.toolCalls.length) {
        messages.push({ role: 'assistant', content: reply.text || null, tool_calls: reply.toolCalls.map((tc) => {
          // Keep the provider's thoughtSignature on the entry when
          // present — Gemini requires it when the functionCall is
          // replayed in history, and the API 400s without it
          // ("Function call is missing a thought_signature"). The
          // raw control dropped it here until 2026-12-11, which
          // invalidated chunk 13 (10/10 function-calling tasks
          // failed); the shipped loop (src/agent-loop.js) and
          // model.js toGeminiContents already carry it. Other
          // providers ignore the extra field.
          const entry = { id: tc.id, type: 'function', function: { name: tc.name, arguments: JSON.stringify(tc.args) } };
          if (tc.thoughtSignature) entry.thoughtSignature = tc.thoughtSignature;
          return entry;
        }) });
        for (const tc of reply.toolCalls) {
          steps.push({ tool: tc.name, args: tc.args, ok: true, result: { note: 'recorded (raw-model control); not executed' }, scoredOnly: true });
          messages.push({ role: 'tool', tool_call_id: tc.id, content: 'Recorded.' });
        }
        continue;
      }
      return { finalAnswer: reply.text || '', steps, modelCalls, promptTokens, completionTokens, costUsd, error: null };
    }

    const m = (reply.text || '').match(/\{[\s\S]*\}/);
    if (!m) {
      return { finalAnswer: reply.text || '', steps, modelCalls, promptTokens, completionTokens, costUsd, error: 'model did not reply with a JSON tool call or final answer' };
    }
    let parsed;
    try { parsed = JSON.parse(m[0]); } catch {
      return { finalAnswer: reply.text || '', steps, modelCalls, promptTokens, completionTokens, costUsd, error: 'model reply was not valid JSON' };
    }
    if (parsed.final != null) {
      return { finalAnswer: String(parsed.final), steps, modelCalls, promptTokens, completionTokens, costUsd, error: null };
    }
    if (parsed.tool) {
      messages.push({ role: 'assistant', content: reply.text });
      steps.push({ tool: parsed.tool, args: parsed.args || {}, ok: true, result: { note: 'recorded (raw-model control); not executed' }, scoredOnly: true });
      messages.push({ role: 'user', content: 'Recorded.' });
      continue;
    }
    return { finalAnswer: reply.text || '', steps, modelCalls, promptTokens, completionTokens, costUsd, error: 'model JSON had neither "tool" nor "final"' };
  }
  return { finalAnswer: null, steps, modelCalls, promptTokens, completionTokens, costUsd, error: 'max steps (' + maxSteps + ') reached without a final answer' };
}

module.exports = { runRawTask, RAW_FC_SYSTEM, RAW_JSON_SYSTEM };

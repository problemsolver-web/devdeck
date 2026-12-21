// Tests for DevDeck 1.8.2 — multi-turn 0/8 + harness-cost fixes.
//
// Diagnosis (2026-12-20, from the recorded BFCL result files):
// 5 of 8 Gemini multi-turn tasks aborted on "max steps per turn (4)"
// because the loop budgeted MODEL CALLS — a turn needing 4 sequential
// tool calls plus its closing reply needed 5 calls. The final
// assistant answer was also missing from the transcript carried into
// the next turn, identical non-consecutive calls got stale cached
// results, and the two tasks the harness lost vs raw Gemini were
// both omitted optional arguments. All offline, stub chat only.
'use strict';

const assert = require('node:assert');
const test = require('node:test');

const agentLoop = require('../src/agent-loop');

const CALC = [{ id: 'calculator', name: 'calculator', description: 'Calculate.', parameters: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] } }];
const LS = [
  { id: 'ls', name: 'ls', description: 'List.', parameters: { type: 'object', properties: {}, required: [] } },
  { id: 'cd', name: 'cd', description: 'Change dir.', parameters: { type: 'object', properties: { folder: { type: 'string' } }, required: ['folder'] } }
];
const usage = { promptTokens: 1, completionTokens: 1 };

test('1.8.2 loop: maxSteps budgets tool rounds — 4 tool rounds + closing reply fits a 4-step cap', async () => {
  let calls = 0;
  const chat = async () => {
    calls++;
    if (calls <= 4) return { text: '', toolCalls: [{ id: 'c' + calls, name: 'calculator', args: { expression: calls + '+' + calls } }], usage };
    return { text: 'all done', toolCalls: [], usage };
  };
  let executions = 0;
  const out = await agentLoop.runAgentLoop({
    chat, execute: async () => { executions++; return { ok: true, data: 'ok' }; },
    tools: CALC, messages: [{ role: 'user', content: 'Four sums.' }],
    mode: 'function-calling', maxSteps: 4, retryDelays: [1, 1]
  });
  assert.equal(out.error, null);
  assert.equal(out.finalAnswer, 'all done');
  assert.equal(executions, 4);
  assert.equal(out.steps.length, 4);
  assert.equal(out.modelCalls, 5, 'the closing text reply does not consume the step budget');
});

test('1.8.2 loop: tool calls beyond the budget still error, unexecuted', async () => {
  const chat = async () => ({ text: '', toolCalls: [{ id: 'c', name: 'calculator', args: { expression: Math.random() + '' } }], usage });
  let executions = 0;
  const out = await agentLoop.runAgentLoop({
    chat, execute: async () => { executions++; return { ok: true, data: 'ok' }; },
    tools: CALC, messages: [{ role: 'user', content: 'Loop forever.' }],
    mode: 'function-calling', maxSteps: 2, retryDelays: [1, 1]
  });
  assert.match(out.error, /max steps \(2\) reached/);
  assert.equal(executions, 2, 'only the budgeted rounds execute');
  assert.equal(out.modelCalls, 3, 'bounded at budget + 1');
});

test('1.8.2 loop: final answer is recorded in the transcript (both modes)', async () => {
  const fc = await agentLoop.runAgentLoop({
    chat: async () => ({ text: 'the answer', toolCalls: [], usage }),
    execute: async () => ({ ok: true, data: 'ok' }),
    tools: CALC, messages: [{ role: 'user', content: 'Hi.' }],
    mode: 'function-calling', maxSteps: 4, retryDelays: [1, 1]
  });
  assert.deepEqual(fc.messages[fc.messages.length - 1], { role: 'assistant', content: 'the answer' },
    'history carried into the next turn must include the turn-ending reply');

  const js = await agentLoop.runAgentLoop({
    chat: async () => ({ text: '{"final": "json answer"}', toolCalls: [], usage }),
    execute: async () => ({ ok: true, data: 'ok' }),
    tools: CALC, messages: [{ role: 'user', content: 'Hi.' }],
    mode: 'json', maxSteps: 4, retryDelays: [1, 1]
  });
  assert.equal(js.messages[js.messages.length - 1].role, 'assistant');
  assert.match(js.messages[js.messages.length - 1].content, /json answer/);
});

test('1.8.2 loop: identical call after other work executes fresh — no stale cache', async () => {
  // ls, cd, ls: the second ls sees a different directory. Before
  // 1.8.2 it got the first ls result from cache and was not
  // recorded as a step.
  const script = [
    { text: '', toolCalls: [{ id: '1', name: 'ls', args: {} }], usage },
    { text: '', toolCalls: [{ id: '2', name: 'cd', args: { folder: 'document' } }], usage },
    { text: '', toolCalls: [{ id: '3', name: 'ls', args: {} }], usage },
    { text: 'done', toolCalls: [], usage }
  ];
  let i = 0;
  const seen = [];
  const out = await agentLoop.runAgentLoop({
    chat: async () => script[i++],
    execute: async (name) => { seen.push(name); return { ok: true, data: name + ' result ' + seen.length }; },
    tools: LS, messages: [{ role: 'user', content: 'Look around.' }],
    mode: 'function-calling', maxSteps: 6, retryDelays: [1, 1]
  });
  assert.equal(out.error, null);
  assert.deepEqual(seen, ['ls', 'cd', 'ls'], 'the second ls really ran');
  assert.equal(out.steps.length, 3, 'and is recorded');
  assert.equal(out.interventions.filter((x) => x.type === 'repeat-cached').length, 0);
});

test('1.8.2 loop: system prompt asks for explicit optional arguments (both modes)', () => {
  assert.match(agentLoop.FC_SYSTEM, /including optional ones/);
  assert.match(agentLoop.JSON_SYSTEM, /including optional ones/);
});

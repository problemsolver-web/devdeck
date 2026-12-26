// Tests for the rival head-to-head driver (wave 3, 2026-12-21).
// All quota-free: mock rival invocations only, no model/API calls.
'use strict';

const assert = require('node:assert');
const test = require('node:test');

const driver = require('../benchmarks/rivals/lib/rival_driver');
const loaders = require('../benchmarks/rivals/lib/loaders');

test('chunks partition the 40-task spread exactly, no duplicates', (t) => {
  const loaded = loaders.load('bfcl', 40, { spread: true });
  if (loaded.status !== 'ready') {
    // BFCL dataset lives in a local venv, not in the repo; CI has no
    // copy. Skip rather than fail — the partition logic is exercised
    // wherever the dataset exists.
    t.skip(`BFCL dataset unavailable: ${loaded.status}`);
    return;
  }
  assert.equal(loaded.tasks.length, 40);
  const seen = [];
  Object.keys(driver.CHUNKS).forEach((chunk) => {
    driver.chunkTasks(loaded.tasks, chunk).forEach((t) => seen.push(t.id));
  });
  assert.equal(seen.length, 40);
  assert.equal(new Set(seen).size, 40);
  assert.deepEqual(seen.slice().sort(), loaded.tasks.map((t) => t.id).sort());
});

test('parseEmittedCalls: calls, final, fences, prose, format errors', () => {
  let p = driver.parseEmittedCalls('{"tool": "cd", "args": {"folder": "x"}}\n{"tool": "ls", "args": {}}');
  assert.equal(p.calls.length, 2);
  assert.equal(p.calls[0].tool, 'cd');
  assert.equal(p.final, null);

  p = driver.parseEmittedCalls('```json\n{"final": "done"}\n```');
  assert.equal(p.final, 'done');
  assert.equal(p.calls.length, 0);

  p = driver.parseEmittedCalls('Sure! {"tool": "grep", "args": {"pattern": "a{b}"}} hope that helps');
  assert.equal(p.calls.length, 1);
  assert.equal(p.calls[0].args.pattern, 'a{b}');

  p = driver.parseEmittedCalls('{"tool": "cd", "args": {folder: x}}');
  assert.equal(p.calls.length, 0);
  assert.equal(p.formatErrors, 1);
  assert.equal(p.final, null, 'broken call attempt is not a final answer');

  p = driver.parseEmittedCalls('No function fits this request.');
  assert.equal(p.calls.length, 0);
  assert.equal(p.final, 'No function fits this request.');
});

test('buildPrompt carries schemas, explicit-args and irrelevance rules', () => {
  const prompt = driver.buildPrompt('Do the thing', [
    { name: 'cd', description: 'Change dir', parameters: { type: 'object', properties: { folder: { type: 'string' } }, required: ['folder'] } }
  ]);
  assert.match(prompt, /including optional ones/);
  assert.match(prompt, /none of the provided functions is relevant/);
  assert.match(prompt, /- cd: Change dir/);
  assert.match(prompt, /"folder"/);
  assert.match(prompt, /Request: Do the thing/);
});

test('runTaskWithRival: call then final, scored by existing scorer', async () => {
  const task = {
    id: 'simple_python_0', category: 'simple_python', prompt: 'Area?',
    functionSchemas: [{ name: 'calculate_triangle_area', description: '', parameters: { type: 'object', properties: {} } }],
    expected: { function: 'calculate_triangle_area', args: { base: 10, height: 5, unit: 'units' } }
  };
  let n = 0;
  const invoke = async () => (++n === 1
    ? { text: '{"tool": "calculate_triangle_area", "args": {"base": 10, "height": 5, "unit": "units"}}', modelCalls: 1, modelsUsed: ['mock'] }
    : { text: '{"final": "25"}', modelCalls: 1, modelsUsed: ['mock'] });
  const outcome = await driver.runTaskWithRival(task, invoke, {});
  assert.equal(outcome.modelCalls, 2);
  assert.equal(driver.scoreOutcome(task, outcome).pass, true);
});

test('runTaskWithRival: step cap enforced', async () => {
  const task = { id: 'x', category: 'simple_python', prompt: 'loop', functionSchemas: [], expected: { function: 'f', args: {} } };
  let n = 0;
  const invoke = async () => { n++; return { text: '{"tool": "f", "args": {}}', modelCalls: 1 }; };
  const outcome = await driver.runTaskWithRival(task, invoke, { maxSteps: 3 });
  assert.equal(n, 3);
  assert.equal(outcome.steps.length, 3);
});

test('runTaskWithRival: daily budget stops cleanly, never overruns', async () => {
  const task = { id: 'x', category: 'simple_python', prompt: 'loop', functionSchemas: [], expected: { function: 'f', args: {} } };
  const budget = { remaining: 2 };
  const invoke = async () => ({ text: '{"tool": "f", "args": {}}', modelCalls: 1 });
  const outcome = await driver.runTaskWithRival(task, invoke, { maxSteps: 6, budget });
  assert.equal(outcome.modelCalls, 2);
  assert.equal(budget.remaining, 0);
  assert.equal(outcome.budgetExhausted, true);
});

test('runTaskWithRival: multi-turn turns, schemas and simulator feedback', async () => {
  const task = {
    id: 'multi_turn_base_0', category: 'multi_turn_base', multiTurn: true,
    turns: [[{ role: 'user', content: 'turn one' }], [{ role: 'user', content: 'turn two' }]],
    turnSchemas: [
      [{ name: 'cd', description: '', parameters: { type: 'object', properties: {} } }],
      [{ name: 'ls', description: '', parameters: { type: 'object', properties: {} } }]
    ],
    expectedTurns: [[{ function: 'cd', args: { folder: 'x' } }], [{ function: 'ls', args: {} }]]
  };
  const prompts = [];
  const invoke = async (prompt, ctx) => {
    prompts.push(prompt);
    if (ctx.turn === 0 && ctx.step === 0) return { text: '{"tool": "cd", "args": {"folder": "x"}}', modelCalls: 1 };
    if (ctx.turn === 1 && ctx.step === 0) return { text: '{"tool": "ls", "args": {}}', modelCalls: 1 };
    return { text: '{"final": "done"}', modelCalls: 1 };
  };
  const execCalls = async (calls) => calls.map((c) => ({ tool: c.tool, result: 'ok-' + c.tool }));
  const outcome = await driver.runTaskWithRival(task, invoke, { execCalls });
  assert.equal(driver.scoreOutcome(task, outcome).pass, true);
  assert.ok(prompts.some((p) => p.includes('Result of cd: ok-cd')), 'simulator feedback reaches the rival');
  assert.ok(prompts[0].includes('- cd:'), 'turn 0 schemas offered');
});

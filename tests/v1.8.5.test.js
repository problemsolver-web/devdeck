// Tests for DevDeck 1.8.5 — OSS adoption wave (ideas reimplemented
// from top OSS agents, no code copied; docs/OSS-ADOPTION.md):
// doom-loop window detection, tool-arg repair, compaction digest.
'use strict';
const assert = require('node:assert');
const test = require('node:test');
const agentLoop = require('../src/agent-loop');

const tools = [
  { id: 'ls', name: 'ls', description: 'list', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: [] } },
  { id: 'cd', name: 'cd', description: 'cd', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  { id: 'calc', name: 'calc', description: 'calc', parameters: { type: 'object', properties: { n: { type: 'number' }, flag: { type: 'boolean' }, items: { type: 'array' } }, required: ['n'] } }
];

function scriptedChat(script) {
  let i = 0;
  return async () => {
    const s = script[Math.min(i++, script.length - 1)];
    if (s.final != null) return { text: s.final, toolCalls: [] };
    return { text: '', toolCalls: [{ id: 'c' + i, name: s.tool, args: s.args || {} }] };
  };
}

test('1.8.5 doom-loop: A-B-A-B-A oscillation nudges, 4th A trips', async () => {
  const executed = [];
  const out = await agentLoop.runAgentLoop({
    chat: scriptedChat([
      { tool: 'ls', args: {} }, { tool: 'cd', args: { path: 'x' } },
      { tool: 'ls', args: {} }, { tool: 'cd', args: { path: 'y' } },
      { tool: 'ls', args: {} }, { tool: 'ls', args: {} }
    ]),
    execute: async (name) => { executed.push(name); return { ok: true, data: name + ' result' }; },
    tools, messages: [{ role: 'user', content: 'explore' }], maxSteps: 15
  });
  // ls executed twice, third ls nudged (not executed), fourth trips.
  assert.deepEqual(executed, ['ls', 'cd', 'ls', 'cd']);
  assert.equal(out.breakerTripped, true);
  assert.match(out.error, /doom-loop/);
  assert.ok(out.interventions.some((i) => i.type === 'doom-loop-nudge'));
});

test('1.8.5 doom-loop: varied exploration under threshold finishes normally', async () => {
  const out = await agentLoop.runAgentLoop({
    chat: scriptedChat([
      { tool: 'ls', args: {} }, { tool: 'cd', args: { path: 'x' } },
      { tool: 'ls', args: {} }, { final: 'done' }
    ]),
    execute: async (name) => ({ ok: true, data: name + ' ok' }),
    tools, messages: [{ role: 'user', content: 'explore' }]
  });
  assert.equal(out.finalAnswer, 'done');
  assert.equal(out.breakerTripped, false);
});

test('1.8.5 arg repair: stringified number/boolean/array coerced + logged', async () => {
  let seen = null;
  const out = await agentLoop.runAgentLoop({
    chat: scriptedChat([
      { tool: 'calc', args: { n: '5', flag: 'true', items: '[1,2]' } },
      { final: 'ok' }
    ]),
    execute: async (name, args) => { seen = args; return { ok: true, data: 'done' }; },
    tools, messages: [{ role: 'user', content: 'calc' }]
  });
  assert.deepEqual(seen, { n: 5, flag: true, items: [1, 2] });
  const repair = out.interventions.find((i) => i.type === 'arg-repair');
  assert.ok(repair && repair.repairs.length === 3);
});

test('1.8.5 arg repair: unrepairable values left untouched (honest failure)', () => {
  const r = agentLoop.repairArgs({ n: 'abc', flag: 'yes' }, tools[2]);
  assert.deepEqual(r.args, { n: 'abc', flag: 'yes' });
  assert.equal(r.repairs.length, 0);
});

test('1.8.5 compaction digest keeps first line + size, bounded', () => {
  const content = 'important first line\n' + 'x'.repeat(5000);
  const d = agentLoop.digestResult(content, 300);
  assert.ok(d.length <= 300);
  assert.match(d, /compacted tool result, 5021 chars/);
  assert.match(d, /important first line/);
  const msgs = [
    { role: 'tool', tool_call_id: '1', content },
    { role: 'tool', tool_call_id: '2', content: 'recent' },
    { role: 'tool', tool_call_id: '3', content: 'recent2' }
  ];
  const out = agentLoop.compactMessages(msgs, 100, 300);
  assert.equal(out.compacted, 1);
  assert.match(out.messages[0].content, /important first line/);
  assert.equal(out.messages[2].content, 'recent2');
});

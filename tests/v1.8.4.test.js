// Tests for DevDeck 1.8.4 — speed: stop duplicating the tool list.
//
// Profiling (2026-12-21, all 86 tools, mocked provider): per-call
// payload ~8.3k tokens, of which the system prompt's "- id:
// description" list was ~7.5k chars (~1.9k tokens, 23%) duplicating
// schemas already sent natively in function-calling mode. Loop
// overhead itself was negligible (8ms over 4 calls). JSON mode has
// no native schemas and keeps the list. Schema compression stays
// opt-in: measured 2026-11-29 at -5 tasks on the 3B.
'use strict';

const assert = require('node:assert');
const test = require('node:test');

const agentLoop = require('../src/agent-loop');
const tools = require('../src/tools');

function appSchemas() {
  return tools.list().map((t) => {
    const properties = {};
    const required = [];
    (t.args || []).forEach((a) => {
      properties[a.name] = { type: a.type || 'string', description: a.description || '' };
      if (a.required) required.push(a.name);
    });
    return { id: t.id, name: t.id, description: t.description, parameters: { type: 'object', properties, required } };
  });
}

test('1.8.4: FC system prompt carries no duplicated tool list (86 tools)', () => {
  const schemas = appSchemas();
  assert.equal(schemas.length, 86);
  const fc = agentLoop.buildSystemPrompt({ mode: 'function-calling', schemas });
  assert.ok(!fc.includes('Available tools:'));
  // Explicit-args + irrelevance behavior must survive the diet.
  assert.match(fc, /Pass every argument the request specifies or implies, including optional ones/);
  assert.match(fc, /none of the provided tools is relevant/);
  assert.ok(fc.length < 1000, 'FC system prompt should be the base + rule only, got ' + fc.length);
});

test('1.8.4: JSON system prompt still lists every tool', () => {
  const schemas = appSchemas();
  const js = agentLoop.buildSystemPrompt({ mode: 'json', schemas });
  assert.match(js, /Available tools:/);
  schemas.forEach((s) => assert.ok(js.includes('- ' + s.id + ': '), 'missing ' + s.id));
});

test('1.8.4: caller system prompt (persona) also skips the FC list', () => {
  const fc = agentLoop.buildSystemPrompt({ mode: 'function-calling', schemas: appSchemas(), system: 'You are Deck.' });
  assert.ok(fc.startsWith('You are Deck.'));
  assert.ok(!fc.includes('Available tools:'));
  assert.match(fc, /none of the provided tools is relevant/);
});

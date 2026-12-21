// Tests for the Gemini provider wiring (benchmarks/rivals/lib/model.js
// Gemini-native path + benchmarks/rivals/lib/surrogate.js).
// All offline: the model client is tested against a local stub HTTP
// server; the surrogate fetcher is tested against a missing socket
// (it must throw, never return a fake value). No key, no network.
'use strict';

const assert = require('node:assert');
const http = require('node:http');
const test = require('node:test');

const modelClient = require('../benchmarks/rivals/lib/model');
const surrogate = require('../benchmarks/rivals/lib/surrogate');

test('gemini: configFromEnv defaults to gemini-3.8-flash with the native base URL and a fallback', () => {
  const cfg = modelClient.configFromEnv({ DEVDECK_MODEL_PROVIDER: 'gemini', DEVDECK_MODEL: '', DEVDECK_MODEL_API_KEY: '' });
  assert.equal(cfg.provider, 'gemini');
  assert.equal(cfg.model, 'gemini-3.8-flash');
  assert.equal(cfg.fallbackModel, 'gemini-3-flash-preview');
  assert.equal(cfg.baseUrl, 'https://generativelanguage.googleapis.com/v1beta');
});

test('gemini: redactKey hides surrogate values as well as sk- keys', () => {
  assert.equal(modelClient.redactKey('token hsurr:abc123XYZ here'), 'token hsurr:…[redacted] here');
});

test('gemini: sanitizeFunctionParameters fills a missing type', () => {
  const out = modelClient.sanitizeFunctionParameters({ type: 'object', properties: { q: { description: 'query' }, n: { type: 'number' }, sub: { type: 'object', properties: { x: {} } } } }, true);
  assert.equal(out.properties.q.type, 'string');
  assert.equal(out.properties.n.type, 'number');
  assert.equal(out.properties.sub.properties.x.type, 'string');
  assert.equal(out.type, 'object');
});

test('gemini: toGeminiContents converts system/user/assistant/tool messages and merges parallel tool results', () => {
  const converted = modelClient.toGeminiContents([
    { role: 'system', content: 'You are Deck.' },
    { role: 'user', content: 'What is 7 * 6?' },
    { role: 'assistant', content: null, tool_calls: [
      { id: 'a1', type: 'function', function: { name: 'calculator', arguments: JSON.stringify({ expression: '7 * 6' }) } },
      { id: 'a2', type: 'function', function: { name: 'calculator', arguments: JSON.stringify({ expression: '8 * 8' }) } }
    ] },
    { role: 'tool', tool_call_id: 'a1', content: JSON.stringify({ value: 42 }) },
    { role: 'tool', tool_call_id: 'a2', content: JSON.stringify({ value: 64 }) }
  ]);
  assert.deepEqual(converted.systemInstruction, { parts: [{ text: 'You are Deck.' }] });
  assert.equal(converted.contents[0].role, 'user');
  assert.equal(converted.contents[1].role, 'model');
  assert.equal(converted.contents[1].parts.length, 2);
  assert.equal(converted.contents[1].parts[0].functionCall.name, 'calculator');
  // Parallel tool results land in ONE user content with two parts
  // (generateContent accepts only 'user'/'model' roles; 'function'
  // 400s — see model.js toGeminiContents).
  assert.equal(converted.contents[2].role, 'user');
  assert.equal(converted.contents[2].parts.length, 2);
  assert.equal(converted.contents[2].parts[0].functionResponse.name, 'calculator');
  assert.deepEqual(converted.contents[2].parts[0].functionResponse.response, { value: 42 });
  assert.deepEqual(converted.contents[2].parts[1].functionResponse.response, { value: 64 });
});

test('gemini: chat() posts native generateContent and parses text + functionCall + usage', async () => {
  let seen = null;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen = { url: req.url, keyHeader: req.headers['x-goog-api-key'], body: JSON.parse(body) };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        candidates: [{ content: { parts: [{ functionCall: { name: 'calculator', args: { expression: '7 * 6' } } }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 15 }
      }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'gemini', model: 'gemini-3.8-flash', fallbackModel: 'gemini-3-flash-preview', apiKey: 'stub-surrogate', baseUrl: 'http://127.0.0.1:' + port };
    const out = await modelClient.chat(cfg, [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'calc 7*6' }
    ], [{ id: 'calculator', description: 'calc', parameters: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] } }]);
    assert.equal(seen.url, '/models/gemini-3.8-flash:generateContent');
    assert.equal(seen.keyHeader, 'stub-surrogate');
    assert.deepEqual(seen.body.systemInstruction, { parts: [{ text: 'sys' }] });
    assert.equal(seen.body.tools[0].functionDeclarations[0].name, 'calculator');
    assert.equal(out.toolCalls.length, 1);
    assert.equal(out.toolCalls[0].name, 'calculator');
    assert.deepEqual(out.toolCalls[0].args, { expression: '7 * 6' });
    assert.ok(out.toolCalls[0].id, 'synthetic tool-call id assigned');
    assert.equal(out.usage.promptTokens, 120);
    assert.equal(out.usage.completionTokens, 15);
    assert.equal(out.modelUsed, 'gemini-3.8-flash');
    assert.ok(cfg._modelsUsed.has('gemini-3.8-flash'));
  } finally { server.close(); }
});

test('gemini: 503 on the primary falls back to gemini-3-flash-preview and records both models', async () => {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.url.indexOf('gemini-3.8-flash') >= 0) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 503, message: 'high demand', status: 'UNAVAILABLE' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'fallback ok' }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3 }
      }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'gemini', model: 'gemini-3.8-flash', fallbackModel: 'gemini-3-flash-preview', apiKey: 'stub-surrogate', baseUrl: 'http://127.0.0.1:' + port };
    const out = await modelClient.chat(cfg, [{ role: 'user', content: 'hi' }], null);
    assert.equal(out.text, 'fallback ok');
    assert.equal(out.modelUsed, 'gemini-3-flash-preview');
    assert.ok(cfg._modelsUsed.has('gemini-3-flash-preview'));
  } finally { server.close(); }
});

test('gemini: parseGeminiResponse throws on a blocked prompt', () => {
  assert.throws(() => modelClient.parseGeminiResponse({ promptFeedback: { blockReason: 'SAFETY' } }), /no candidates/);
  assert.throws(() => modelClient.parseGeminiResponse({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] }), /safety/);
});

test('gemini: thoughtSignature round-trips through chat() and back into history', async () => {
  const seenBodies = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      seenBodies.push(parsed);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        candidates: [{ content: { parts: [{ functionCall: { name: 'calculator', args: { expression: '7 * 6' }, id: 'call_abc' }, thoughtSignature: 'sig-123' }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 5 }
      }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const cfg = { provider: 'gemini', model: 'gemini-3-flash-preview', fallbackModel: null, apiKey: 'stub-surrogate', baseUrl: 'http://127.0.0.1:' + port };
    const tools = [{ id: 'calculator', description: 'calc', parameters: { type: 'object', properties: { expression: { type: 'string' } } } }];
    const out = await modelClient.chat(cfg, [{ role: 'user', content: 'calc 7*6' }], tools);
    assert.equal(out.toolCalls[0].id, 'call_abc');
    assert.equal(out.toolCalls[0].thoughtSignature, 'sig-123');
    // Second call: replay the assistant tool_calls entry the way the
    // shipped loop does — the outgoing functionCall must carry the
    // signature back, or the API rejects the call (400).
    const messages = [
      { role: 'user', content: 'calc 7*6' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_abc', type: 'function', thoughtSignature: 'sig-123', function: { name: 'calculator', arguments: JSON.stringify({ expression: '7 * 6' }) } }] },
      { role: 'tool', tool_call_id: 'call_abc', content: JSON.stringify({ value: 42 }) }
    ];
    await modelClient.chat(cfg, messages, tools);
    const fnPart = seenBodies[1].contents[1].parts.find((p) => p.functionCall);
    assert.equal(fnPart.thoughtSignature, 'sig-123');
    assert.equal(fnPart.functionCall.name, 'calculator');
  } finally { server.close(); }
});

test('surrogate: fetchSurrogate throws (never a fake value) when authd is unreachable', async () => {
  const prev = process.env.JARVIS_AUTHD_SOCK;
  process.env.JARVIS_AUTHD_SOCK = '/tmp/definitely-no-such-socket-12345.sock';
  try {
    await assert.rejects(surrogate.fetchSurrogate('custom.google-ai-studio', 'access_token'), /authd/);
  } finally {
    if (prev === undefined) delete process.env.JARVIS_AUTHD_SOCK;
    else process.env.JARVIS_AUTHD_SOCK = prev;
  }
});

test('surrogate: resolveConfig passes non-Gemini configs through untouched', async () => {
  const cfg = { provider: 'openai', model: 'gpt-4o-mini', apiKey: '' };
  const out = await modelClient.resolveConfig(cfg);
  assert.equal(out, cfg);
});

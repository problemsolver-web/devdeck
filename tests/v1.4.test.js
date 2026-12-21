// Tests for DevDeck 1.4.0 — web_search fallback chain, multi-turn
// mitigations, plan-then-execute mode, schema compression.
//
// All offline: stub fetches, stub chat functions, a local stub HTTP
// server for the model client, and a fake multi-turn driver. No key,
// no network, no benchmark data.
//
// Each test names the 1.3.0 verdict it answers (BFCL v4 40-task
// spread, 3B: harness 18/38; multi-turn 0/8, web_search 0/2;
// DevDeck Bench generality 1/9; prompt tokens 395,392 vs control
// 29,360).
'use strict';

const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const agentLoop = require('../src/agent-loop');
const agent = require('../benchmarks/rivals/lib/agent');
const webSearch = require('../benchmarks/rivals/lib/web_search');
const { Executor } = require('../benchmarks/rivals/lib/executor');

function scratch() { return fs.mkdtempSync(path.join(os.tmpdir(), 'devdeck-14-test-')); }

async function listen(server) {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return server.address().port;
}

const CALC = [{ id: 'calculator', name: 'calculator', description: 'Calculate.', parameters: { type: 'object', properties: { expression: { type: 'string', description: 'the arithmetic expression to evaluate' } }, required: ['expression'] } }];

// --- Fix #1: web_search fallback chain -----------------------------------
// 1.3.0: 0/2. Two live failure modes found 2026-11-29: (a) the proxy
// intermittently serves an "anomaly" page for DuckDuckGo, and (b)
// the live Lite page uses single-quoted attributes, which the old
// parser (double quotes only) matched zero times — a page WITH
// results was reported as "no parseable results".

test('1.4 web search: lite parser accepts single-quoted attributes and decodes uddg redirect links', () => {
  const html = '<a href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FTea&amp;rut=abc" class=\'result-link\'>Tea - Wikipedia</a>'
    + '<td class=\'result-snippet\'>Tea is an aromatic beverage.</td>'
    + '<a class=\'result-link\' href=\'https://example.com/b\'>Second</a><td class=\'result-snippet\'>Other snippet.</td>';
  const out = webSearch.parseLiteResults(html);
  assert.equal(out.length, 2);
  assert.equal(out[0].title, 'Tea - Wikipedia');
  assert.equal(out[0].url, 'https://en.wikipedia.org/wiki/Tea', 'uddg redirect must decode to the real target');
  assert.equal(out[0].snippet, 'Tea is an aromatic beverage.');
  assert.equal(out[1].url, 'https://example.com/b');
});

test('1.4 web search: html parser reads result__a + result__snippet pairs', () => {
  const html = '<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa&amp;rut=x">First Title</a>'
    + '<a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa&amp;rut=x">First snippet text.</a>'
    + '<a class="result__a" href="https://example.com/b">Second</a><a class="result__snippet" href="https://example.com/b">Second snippet.</a>';
  const out = webSearch.parseHtmlResults(html);
  assert.equal(out.length, 2);
  assert.equal(out[0].title, 'First Title');
  assert.equal(out[0].url, 'https://example.com/a');
  assert.equal(out[0].snippet, 'First snippet text.');
});

test('1.4 web search: wikipedia parser reads the search API response', () => {
  const json = { query: { search: [
    { title: 'Quarterback', snippet: 'The <span class="searchmatch">quarterback</span> is…' },
    { title: 'NFL records', snippet: 'Records set by players.' }
  ] } };
  const out = webSearch.parseWikipediaResults(json);
  assert.equal(out.length, 2);
  assert.equal(out[0].url, 'https://en.wikipedia.org/wiki/Quarterback');
  assert.equal(out[0].snippet, 'The quarterback is…');
  assert.equal(out[1].title, 'NFL records');
});

test('1.4 web search: chain falls back lite -> html -> wikipedia and reports the backend used', async () => {
  // lite returns the anomaly page (no results) three times, then
  // the chain moves to html, which returns a real page.
  const html = '<a class="result__a" href="https://example.com/a">A</a><a class="result__snippet" href="https://example.com/a">snip</a>';
  let calls = 0;
  const chainFetch = async (url) => {
    calls++;
    if (String(url).includes('lite.duckduckgo')) return { ok: true, text: async () => '<html>anomaly</html>' };
    return { ok: true, text: async () => html };
  };
  const out = await webSearch.search('tea', 10, chainFetch, { retryDelayMs: 0 });
  assert.equal(out.ok, true);
  assert.equal(out.backend, 'ddg-html');
  assert.equal(out.results.length, 1);
  assert.equal(calls, 4, 'lite retried 3 times (intermittent anomaly page), then html once');
});

test('1.4 web search: lite retry catches a real page on the third attempt', async () => {
  let liteCalls = 0;
  const html = '<a class=\'result-link\' href=\'https://example.com/a\'>A</a><td class=\'result-snippet\'>snip</td>';
  const fetchFn = async (url) => {
    if (!String(url).includes('lite.duckduckgo')) throw new Error('must not reach html backend');
    liteCalls++;
    if (liteCalls < 3) return { ok: true, text: async () => '<html>anomaly</html>' };
    return { ok: true, text: async () => html };
  };
  const out = await webSearch.search('tea', 10, fetchFn, { retryDelayMs: 0 });
  assert.equal(out.ok, true);
  assert.equal(out.backend, 'ddg-lite');
  assert.equal(liteCalls, 3);
});

test('1.4 web search: when duckduckgo is fully blocked, wikipedia still returns real results', async () => {
  const wikiJson = JSON.stringify({ query: { search: [{ title: 'Tea', snippet: 'A drink.' }] } });
  const fetchFn = async (url) => {
    if (String(url).includes('wikipedia')) return { ok: true, text: async () => wikiJson };
    return { ok: true, text: async () => '<html>anomaly</html>' };
  };
  const out = await webSearch.search('tea', 10, fetchFn);
  assert.equal(out.ok, true);
  assert.equal(out.backend, 'wikipedia');
  assert.equal(out.results[0].title, 'Tea');
});

test('1.4 web search: all backends failing reports every attempt, never invents results', async () => {
  const failFetch = async () => { throw new Error('ECONNREFUSED'); };
  const out = await webSearch.search('tea', 10, failFetch);
  assert.equal(out.ok, false);
  assert.equal(out.attempts.length, 3);
  assert.deepEqual(out.attempts.map((a) => a.backend), ['ddg-lite', 'ddg-html', 'wikipedia']);
  assert.match(out.error, /all search backends failed/);
  const emptyFetch = async () => ({ ok: true, text: async () => '<html>nothing here</html>' });
  const empty = await webSearch.search('tea', 10, emptyFetch);
  assert.equal(empty.ok, false);
  assert.match(empty.error, /no parseable results/);
});

test('1.4 web search: fetches carry browser-like headers (DDG anomaly fix)', async () => {
  // DuckDuckGo answers HTTP 202 "anomaly" to requests with only a
  // bare User-Agent; with a full Firefox UA + Accept +
  // Accept-Language the same Node fetch gets real results (4/4,
  // measured 2026-11-29). The headers must be sent on every fetch.
  let seen = null;
  const html = '<a class=\'result-link\' href=\'https://example.com/a\'>A</a><td class=\'result-snippet\'>snip</td>';
  const fetchFn = async (url, opts) => {
    seen = (opts && opts.headers) || {};
    return { ok: true, text: async () => html };
  };
  const out = await webSearch.tryBackend('ddg-lite', 'tea', 10, fetchFn);
  assert.equal(out.ok !== false && Array.isArray(out.results), true);
  assert.match(String(seen['User-Agent'] || ''), /Firefox\//, 'User-Agent must look like a browser, got: ' + seen['User-Agent']);
  assert.match(String(seen.Accept || ''), /text\/html/, 'Accept must ask for HTML, got: ' + seen.Accept);
  assert.ok(String(seen['Accept-Language'] || '').length > 0, 'Accept-Language must be present');
});

// --- Fix #4: schema compression (prompt token diet round 2) ---------------

test('1.4 loop: compressSchemas drops parameter descriptions, keeps types/enums/required, truncates long descriptions', () => {
  const schemas = [{
    id: 'get_weather', name: 'get_weather',
    description: 'Get the current weather for a city. '.repeat(10),
    parameters: {
      type: 'object',
      properties: {
        city: { type: 'string', description: 'the city to look up, e.g. Paris' },
        unit: { type: 'string', enum: ['celsius', 'fahrenheit'], description: 'temperature unit' },
        nested: { type: 'object', properties: { x: { type: 'number', description: 'inner' } } }
      },
      required: ['city']
    }
  }];
  const out = agentLoop.compressSchemas(schemas);
  assert.equal(out[0].id, 'get_weather');
  assert.ok(out[0].description.length <= 160, 'description truncated to 160, got ' + out[0].description.length);
  assert.equal(out[0].parameters.properties.city.description, undefined, 'parameter descriptions are dropped');
  assert.equal(out[0].parameters.properties.city.type, 'string', 'parameter types are kept');
  assert.deepEqual(out[0].parameters.properties.unit.enum, ['celsius', 'fahrenheit'], 'enums are kept');
  assert.deepEqual(out[0].parameters.required, ['city'], 'required is kept');
  assert.equal(out[0].parameters.properties.nested.properties.x.type, 'number', 'nested properties are kept');
});

test('1.4 harness: BFCL boilerplate is stripped so compression keeps the real description', () => {
  const boiler = 'This tool belongs to the Web Search API category. It provides functions to search the web and browse search results. Tool description: This function queries the search engine for the provided keywords and region.';
  // Only the category sentence and the "Tool description: " marker go:
  // the purpose clause ("It provides functions to search the web...")
  // is the most informative part — cutting it flipped the 3B model
  // from calling search_engine_query to answering "NO tool"
  // (web_search_0, measured 2026-11-29 with the live model).
  assert.equal(agent.stripBfclBoilerplate(boiler), 'It provides functions to search the web and browse search results. This function queries the search engine for the provided keywords and region.');
  assert.equal(agent.stripBfclBoilerplate('Plain description, no boilerplate.'), 'Plain description, no boilerplate.');
  assert.equal(agent.stripBfclBoilerplate(''), '');
  // End to end: the stripped description survives the 160-char cap.
  const compressed = agentLoop.compressSchemas([{ id: 'search_engine_query', name: 'search_engine_query', description: agent.stripBfclBoilerplate(boiler), parameters: { type: 'object', properties: {} } }]);
  assert.ok(compressed[0].description.includes('queries the search engine'), 'real description must survive compression, got: ' + compressed[0].description);
  assert.ok(compressed[0].description.includes('search the web'), 'purpose clause must survive compression, got: ' + compressed[0].description);
});

test('1.4 harness: BFCL boilerplate strip is off by default and on with stripBoilerplate:true', () => {
  const boiler = 'This tool belongs to the Web Search API category. It provides functions to search the web and browse search results. Tool description: This function queries the search engine.';
  const task = { functionSchemas: [{ name: 'search_engine_query', description: boiler, parameters: { type: 'object', properties: {} } }] };
  // Default: full 1.3.0-style descriptions. The strip is opt-in
  // since 2026-11-29: a live+parallel probe showed it costs ~3
  // tasks on the 3B model (live_parallel_multiple_1-1-0 failed
  // identically in all three strip-on runs and passed with full
  // descriptions; parallel_1 likewise).
  assert.equal(agent.taskSchemas(task)[0].description, boiler);
  assert.equal(agent.taskSchemas(task, {})[0].description, boiler);
  assert.equal(agent.taskSchemas(task, { stripBoilerplate: false })[0].description, boiler);
  assert.equal(agent.taskSchemas(task, { stripBoilerplate: true })[0].description, 'It provides functions to search the web and browse search results. This function queries the search engine.');
});

test('1.4 loop: compressSchemas option sends compressed schemas to the model', async () => {
  let seenTools = null;
  let seenSystem = '';
  const chat = async (messages, tools) => {
    seenTools = tools;
    seenSystem = messages[0].content;
    return { text: 'done', toolCalls: [], usage: { promptTokens: 10, completionTokens: 5 } };
  };
  const execute = async () => ({ ok: true, data: 'ok' });
  const longDesc = 'Do the thing. '.repeat(30);
  const tools = [{ id: 'f', name: 'f', description: longDesc, parameters: { type: 'object', properties: { a: { type: 'string', description: 'param a, long' } }, required: ['a'] } }];
  await agentLoop.runAgentLoop({
    chat, execute, tools, messages: [{ role: 'user', content: 'hi' }],
    mode: 'function-calling', maxSteps: 3, retryDelays: [1, 1], compressSchemas: true
  });
  assert.ok(seenTools[0].description.length <= 160);
  assert.equal(seenTools[0].parameters.properties.a.description, undefined);
  assert.ok(!seenSystem.includes(longDesc), 'the system prompt must not carry the uncompressed description');
});

// --- Fix #3: plan-then-execute mode ---------------------------------------

test('1.4 loop: plan mode writes a plan first, verifies deliverables, and records the plan', async () => {
  const calls = [];
  const chat = async (messages, tools) => {
    calls.push({ tools: tools ? tools.length : 0, system: messages[0].content });
    if (calls.length === 1) {
      // Planning call: no tools offered, plan JSON back.
      assert.equal(tools, null, 'the planning call must not offer tools');
      return { text: '{"steps": [{"tool": "calculator", "purpose": "work out 2+2", "deliverable": "answer.txt"}]}', toolCalls: [], usage: { promptTokens: 10, completionTokens: 5 } };
    }
    if (calls.length === 2) {
      return { text: '', toolCalls: [{ id: 'c1', name: 'calculator', args: { expression: '2+2' } }], usage: { promptTokens: 10, completionTokens: 5 } };
    }
    return { text: '4', toolCalls: [], usage: { promptTokens: 10, completionTokens: 5 } };
  };
  const execute = async () => ({ ok: true, data: '4' });
  let verified = 0;
  const out = await agentLoop.runAgentLoop({
    chat, execute, tools: CALC,
    messages: [{ role: 'user', content: 'Work out 2+2 and save it.' }],
    mode: 'function-calling', maxSteps: 6, retryDelays: [1, 1],
    planMode: true,
    verifyDeliverable: async (step) => { verified++; assert.equal(step.deliverable, 'answer.txt'); return { ok: true, detail: 'exists' }; }
  });
  assert.equal(out.error, null, out.error || '');
  assert.equal(out.finalAnswer, '4');
  assert.equal(out.plan.steps.length, 1);
  assert.equal(out.plan.steps[0].tool, 'calculator');
  assert.equal(verified, 1, 'every plan step is verified once');
  assert.equal(out.planRetryUsed, false, 'no retry when all deliverables exist');
  assert.ok(calls[1].system.includes('Your plan for this task'), 'the plan is injected into the working system prompt');
});

test('1.4 loop: plan mode retries once when a deliverable is missing, then finishes', async () => {
  let n = 0;
  const chat = async () => {
    n++;
    if (n === 1) return { text: '{"steps": [{"tool": "calculator", "purpose": "work out 2+2", "deliverable": "answer.txt"}]}', toolCalls: [], usage: { promptTokens: 1, completionTokens: 1 } };
    if (n === 2) return { text: '', toolCalls: [{ id: 'c1', name: 'calculator', args: { expression: '2+2' } }], usage: { promptTokens: 1, completionTokens: 1 } };
    if (n === 3) return { text: '4', toolCalls: [], usage: { promptTokens: 1, completionTokens: 1 } };
    // Retry round: the model is told answer.txt is missing and
    // calls the tool again with a different expression.
    if (n === 4) return { text: '', toolCalls: [{ id: 'c2', name: 'calculator', args: { expression: '2+3' } }], usage: { promptTokens: 1, completionTokens: 1 } };
    return { text: '5', toolCalls: [], usage: { promptTokens: 1, completionTokens: 1 } };
  };
  const execute = async () => ({ ok: true, data: 'ok' });
  let verifies = 0;
  const out = await agentLoop.runAgentLoop({
    chat, execute, tools: CALC,
    messages: [{ role: 'user', content: 'Work out 2+2 and save it.' }],
    mode: 'function-calling', maxSteps: 6, retryDelays: [1, 1],
    planMode: true,
    verifyDeliverable: async () => { verifies++; return verifies === 1 ? { ok: false, detail: 'missing: answer.txt' } : { ok: true, detail: 'exists' }; }
  });
  assert.equal(out.error, null, out.error || '');
  assert.equal(out.planRetryUsed, true, 'one retry round was used');
  assert.equal(verifies, 2, 'verified once, then once more after the retry');
  assert.equal(out.interventions.filter((i) => i.type === 'plan-retry').length, 1, 'exactly one plan retry, never two');
  assert.equal(out.finalAnswer, '5');
});

test('1.4 loop: plan mode with an unparseable plan proceeds without one and records planError', async () => {
  const chat = async (messages, tools) => {
    if (tools === null) return { text: 'I will just do it, no JSON here.', toolCalls: [], usage: { promptTokens: 1, completionTokens: 1 } };
    return { text: 'done', toolCalls: [], usage: { promptTokens: 1, completionTokens: 1 } };
  };
  const execute = async () => ({ ok: true, data: 'ok' });
  const out = await agentLoop.runAgentLoop({
    chat, execute, tools: CALC,
    messages: [{ role: 'user', content: 'hi' }],
    mode: 'function-calling', maxSteps: 3, retryDelays: [1, 1], planMode: true,
    verifyDeliverable: async () => { throw new Error('must not be called without a plan'); }
  });
  assert.equal(out.plan, null);
  assert.match(out.planError || '', /not a valid plan/);
  assert.equal(out.finalAnswer, 'done');
  assert.equal(out.planRetryUsed, false);
});

test('1.4 loop: plan mode off by default — no planning call is made', async () => {
  let calls = 0;
  const chat = async () => { calls++; return { text: 'done', toolCalls: [], usage: { promptTokens: 1, completionTokens: 1 } }; };
  const execute = async () => ({ ok: true, data: 'ok' });
  const out = await agentLoop.runAgentLoop({
    chat, execute, tools: CALC,
    messages: [{ role: 'user', content: 'hi' }],
    mode: 'function-calling', maxSteps: 3, retryDelays: [1, 1]
  });
  assert.equal(calls, 1, 'without planMode there is exactly one model call');
  assert.equal(out.plan, null);
  assert.equal(out.modelCalls, 1);
});

// --- Fix #2: multi-turn mitigations ---------------------------------------
// 1.3.0: multi-turn 0/8, failure mode is under-calling (2 calls where
// 3 expected). The mitigations are harness-side options, off by
// default, measured one at a time by the runner's --categories
// filter. The fake driver below returns 'ok' for every call; the
// stub model server is request-count driven.

const MT_TASK = {
  id: 'mt-test', multiTurn: true,
  turns: [
    [{ role: 'user', content: 'Step one: make a temp dir and move the report into it.' }],
    [{ role: 'user', content: 'Step two: check the report for budget analysis.' }]
  ],
  turnSchemas: [
    [
      { name: 'cd', description: 'Change directory.', parameters: { type: 'object', properties: { folder: { type: 'string' } } } },
      { name: 'mkdir', description: 'Make a directory.', parameters: { type: 'object', properties: { dir_name: { type: 'string' } } } },
      { name: 'mv', description: 'Move a file.', parameters: { type: 'object', properties: { source: { type: 'string' }, destination: { type: 'string' } } } }
    ],
    [
      { name: 'cd', description: 'Change directory.', parameters: { type: 'object', properties: { folder: { type: 'string' } } } },
      { name: 'grep', description: 'Search a file.', parameters: { type: 'object', properties: { file_name: { type: 'string' }, pattern: { type: 'string' } } } }
    ]
  ],
  functionSchemas: [],
  expectedTurns: [[{ function: 'cd', args: {} }], [{ function: 'grep', args: {} }]]
};

const FAKE_DRIVER = { execCalls: async (calls) => calls.map(() => 'simulated result') };

test('1.4 multi-turn: nudge appends the make-all-calls instruction to each turn', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      seen.push(parsed.messages.map((m) => String(m.content || '')).join('\n'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'turn done' } }], usage: { prompt_tokens: 10, completionTokens: 5 } }));
    });
  });
  const port = await listen(server);
  try {
    const dir = scratch();
    const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const out = await agent.runTask(cfg, ex, MT_TASK, { mode: 'function-calling', multiTurnDriver: FAKE_DRIVER, multiTurnNudge: true });
    assert.equal(out.error, null, out.error || '');
    assert.equal(seen.length, 2, 'one model call per turn, no extra calls');
    assert.ok(seen[0].includes('make ALL the tool calls'), 'turn 1 must carry the nudge, got: ' + seen[0].slice(0, 400));
    assert.ok(seen[1].includes('make ALL the tool calls'), 'turn 2 must carry the nudge');
  } finally { server.close(); }
});

test('1.4 multi-turn: re-prompt fires once after a turn that made calls, and a DONE reply keeps the first answer', async () => {
  let requests = 0;
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      requests++;
      const parsed = JSON.parse(body);
      seen.push(parsed.messages.map((m) => String(m.content || '')).join('\n'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (requests === 1) {
        // Turn 1: one call, then text.
        res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'cd', arguments: JSON.stringify({ folder: 'document' }) } }] } }], usage: { prompt_tokens: 10, completionTokens: 10 } }));
      } else if (requests === 2) {
        res.end(JSON.stringify({ choices: [{ message: { content: 'turn one done' } }], usage: { prompt_tokens: 10, completionTokens: 5 } }));
      } else if (requests === 3) {
        // Re-prompt round: the model says DONE, no calls.
        res.end(JSON.stringify({ choices: [{ message: { content: 'DONE' } }], usage: { prompt_tokens: 10, completionTokens: 5 } }));
      } else if (requests === 4) {
        // Turn 2: no calls, text only — must NOT be re-prompted.
        res.end(JSON.stringify({ choices: [{ message: { content: 'turn two done' } }], usage: { prompt_tokens: 10, completionTokens: 5 } }));
      } else {
        res.end(JSON.stringify({ choices: [{ message: { content: 'unexpected' } }], usage: { prompt_tokens: 10, completionTokens: 5 } }));
      }
    });
  });
  const port = await listen(server);
  try {
    const dir = scratch();
    const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const out = await agent.runTask(cfg, ex, MT_TASK, { mode: 'function-calling', multiTurnDriver: FAKE_DRIVER, multiTurnRepPrompt: true });
    assert.equal(out.error, null, out.error || '');
    assert.equal(requests, 4, 'turn 1 (2 calls) + re-prompt (1) + turn 2 (1) = 4 model calls, got ' + requests);
    assert.ok(seen[2].includes('Review the turn once more'), 'request 3 must be the re-prompt, got: ' + seen[2].slice(-300));
    assert.equal(out.stepsByTurn[0].length, 1, 'turn 1 keeps its one call');
    assert.equal(out.finalAnswer, 'turn two done', 'a DONE re-prompt reply must not replace the turn answer');
  } finally { server.close(); }
});

test('1.4 multi-turn: re-prompt round calls are recorded on the same turn', async () => {
  let requests = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      requests++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (requests === 1) {
        res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'cd', arguments: JSON.stringify({ folder: 'document' }) } }] } }], usage: { prompt_tokens: 10, completionTokens: 10 } }));
      } else if (requests === 2) {
        res.end(JSON.stringify({ choices: [{ message: { content: 'turn one done' } }], usage: { prompt_tokens: 10, completionTokens: 5 } }));
      } else if (requests === 3) {
        // Re-prompt round: the model makes the missing call.
        res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [{ id: 'c2', type: 'function', function: { name: 'mkdir', arguments: JSON.stringify({ dir_name: 'temp' }) } }] } }], usage: { prompt_tokens: 10, completionTokens: 10 } }));
      } else if (requests === 4) {
        res.end(JSON.stringify({ choices: [{ message: { content: 'now done' } }], usage: { prompt_tokens: 10, completionTokens: 5 } }));
      } else {
        res.end(JSON.stringify({ choices: [{ message: { content: 'turn two done' } }], usage: { prompt_tokens: 10, completionTokens: 5 } }));
      }
    });
  });
  const port = await listen(server);
  try {
    const dir = scratch();
    const ex = new Executor({ allowedFolders: [dir], checkpointDir: dir });
    const cfg = { provider: 'openai', model: 'stub', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + port + '/v1', priceIn: null, priceOut: null };
    const out = await agent.runTask(cfg, ex, MT_TASK, { mode: 'function-calling', multiTurnDriver: FAKE_DRIVER, multiTurnRepPrompt: true });
    assert.equal(out.error, null, out.error || '');
    assert.equal(out.stepsByTurn[0].length, 2, 'the re-prompt call lands on turn 1, not a new turn');
    assert.deepEqual(out.stepsByTurn[0].map((s) => s.tool), ['cd', 'mkdir']);
    assert.equal(out.stepsByTurn[0][1].turn, 0);
  } finally { server.close(); }
});

// --- Runner flags ----------------------------------------------------------

test('1.4 runner: --plan parses through parseArgs', () => {
  const bench = require('../scripts/devdeck-bench');
  const o = bench.parseArgs(['--plan', '--label', 'x']);
  assert.equal(o.plan, true);
  assert.equal(bench.parseArgs([]).plan, false);
});

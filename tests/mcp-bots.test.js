// DevDeck tests — MCP client/server + bot roster + checkpoints + sandbox.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { listToolsFrom, callToolOn } = require('../src/mcp-client');
const mcpServer = require('../src/mcp-server');
const bots = require('../src/bots');
const sandbox = require('../src/sandbox');

const fakeServer = { command: process.execPath, args: [path.join(__dirname, 'helpers', 'fake-mcp-server.js')] };

test('mcp client: lists tools from a stdio JSON-RPC server', async () => {
  const tools = await listToolsFrom(fakeServer, 10000);
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, 'echo');
});

test('mcp client: calls a tool and returns its result', async () => {
  const result = await callToolOn(fakeServer, 'echo', { text: 'hello' }, 10000);
  assert.ok(JSON.stringify(result).includes('echo: hello'));
});

test('mcp client: starting a missing command fails with a plain error', async () => {
  await assert.rejects(
    listToolsFrom({ command: 'devdeck-definitely-not-a-real-command-xyz' }, 5000),
    /Could not start MCP server|did not start/
  );
});

test('mcp server: initialize + tools/list works over the handler', () => {
  const init = mcpServer.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.equal(init.result.serverInfo.name, 'DevDeck');
  const list = mcpServer.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  assert.deepEqual(list.result.tools.map((t) => t.name), ['system-info', 'list-files']);
});

test('mcp server: only read tools exist — writes are refused', () => {
  const res = mcpServer.handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'write-file', arguments: { path: 'x', content: 'y' } } });
  assert.ok(res.error, 'write-file must not be a tool');
  assert.match(res.error.message, /only exposes/);
});

test('mcp server: list-files outside allowed folders is refused', () => {
  const res = mcpServer.handleMessage({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'list-files', arguments: { path: 'C:\\Windows\\System32' } } });
  assert.ok(res.error);
});

test('bots: roster lists three specialists, each with a job', () => {
  const list = bots.list();
  assert.deepEqual(list.map((b) => b.id), ['coder', 'researcher', 'organizer']);
  assert.ok(bots.get('coder').systemPrompt.length > 50);
});

test('bots: @Coder mention routes to Coder; unknown @name is reported', () => {
  assert.deepEqual(bots.parseMention('@Coder debug this function'), { botId: 'coder', text: 'debug this function' });
  const unknown = bots.parseMention('@Wizard do magic');
  assert.equal(unknown.botId, null);
  assert.equal(unknown.unknown, 'Wizard');
  assert.equal(bots.parseMention('just a normal message'), null);
});

test('bots: suggest() proposes a bot for coding text, none for small talk', () => {
  assert.equal(bots.suggest('debug this javascript function').id, 'coder');
  assert.equal(bots.suggest('hello, how are you?'), null);
});

test('sandbox: modes validate, default is workspace', () => {
  assert.equal(sandbox.defaultMode(), 'workspace');
  assert.equal(sandbox.isValidMode('windows-sandbox'), true);
  assert.equal(sandbox.isValidMode('yolo'), false);
  assert.equal(sandbox.describe('host').id, 'host');
});

test('sandbox: Windows Sandbox config maps folders read-only, networking off', () => {
  const xml = sandbox.windowsSandboxConfig({ allowedFolders: ['C:\\Users\\Test\\Desktop'] });
  assert.ok(xml.includes('Networking>Disable'));
  assert.ok(xml.includes('ReadOnly>true'));
  assert.ok(xml.includes('C:\\Users\\Test\\Desktop'));
  assert.ok(!xml.includes('<script'));
});

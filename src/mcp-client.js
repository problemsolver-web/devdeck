// DevDeck MCP client — src/mcp-client.js (v1.0).
//
// A real, minimal MCP (Model Context Protocol) client over stdio
// JSON-RPC 2.0. It speaks the MCP handshake (initialize, notifications/
// initialized, tools/list, tools/call) with a local server process the
// user configured in Settings > MCP servers.
//
// Safety rules (non-negotiable):
//  - Only local commands the user added by hand, never remote URLs,
//    never auto-installed servers.
//  - No credentials are ever sent to a server: no API key, no bridge
//    token, no pairing code. Tool arguments are passed through only
//    after the user approved the call in DevDeck.
//  - Every call has a timeout (default 30s) and the child is killed
//    on timeout or on process exit.
//  - Server output is treated as data and passed through the
//    injection scanner before DevDeck acts on it (see main.js).
//
// Node only (uses child_process). Not loaded in the renderer.
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');

const MCP_PROTOCOL_VERSION = '2024-11-05';
const DEFAULT_TIMEOUT_MS = 30000;
// One shared version source (package.json), not a literal —
// the version literal here drifted five releases behind.
let CLIENT_VERSION = '';
try { CLIENT_VERSION = require('../package.json').version || ''; } catch { CLIENT_VERSION = ''; }

// v1.8.0: a spawned MCP server used to inherit the whole parent
// environment — including GITHUB_TOKEN and the user's API keys.
// It now gets a minimal allowlist: PATH and the standard runtime
// vars a local server needs, nothing secret-bearing.
const SAFE_ENV_KEYS = [
  'PATH', 'PATHEXT', 'SystemRoot', 'windir', 'TEMP', 'TMP',
  'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME',
  'LANG', 'LC_ALL', 'TERM'
];
function minimalEnv() {
  const env = { MCP_TRANSPORT: 'stdio' };
  for (const key of SAFE_ENV_KEYS) {
    if (process.env[key] != null) env[key] = process.env[key];
  }
  return env;
}

class McpClient {
  constructor(server) {
    if (!server || !server.command) throw new Error('MCP server needs a command.');
    this.server = server;
    this.child = null;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.decoder = new StringDecoder('utf8');
    this.initialized = false;
    this.startPromise = null;
  }

  start(timeoutMs) {
    if (this.initialized) return Promise.resolve(this);
    if (this.startPromise) return this.startPromise;
    const timeout = timeoutMs || DEFAULT_TIMEOUT_MS;
    this.startPromise = new Promise((resolve, reject) => {
      let settled = false;
      const fail = (err) => { if (!settled) { settled = true; this._kill(); reject(err); } };
      const timer = setTimeout(() => fail(new Error('MCP server "' + this.server.command + '" did not start within ' + timeout + 'ms.')), timeout);
      try {
        this.child = spawn(this.server.command, Array.isArray(this.server.args) ? this.server.args.map(String) : [], {
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
          env: minimalEnv()
        });
      } catch (err) { clearTimeout(timer); return fail(err); }
      this.child.on('error', (err) => { clearTimeout(timer); fail(new Error('Could not start MCP server "' + this.server.command + '": ' + err.message)); });
      // A dead server's pipes emit EPIPE; without handlers that
      // crashes the whole app as an unhandled 'error' event.
      this.child.stdin.on('error', () => {});
      this.child.stdout.on('error', () => {});
      this.child.stderr.on('error', () => {});
      this.child.stdout.on('data', (chunk) => this._onData(chunk));
      this.child.stderr.on('data', () => { /* server logs: ignored, never shown as tool output */ });
      this.child.on('exit', (code) => {
        if (!settled) { settled = true; clearTimeout(timer); reject(new Error('MCP server exited during start (code ' + code + ').')); }
        this._rejectAll(new Error('MCP server exited.'));
      });
      // Handshake: initialize -> notifications/initialized.
      this._request('initialize', {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'DevDeck', version: CLIENT_VERSION }
      }, timeout).then(() => {
        this._notify('notifications/initialized', {});
        this.initialized = true;
        clearTimeout(timer); settled = true; resolve(this);
      }).catch((err) => { clearTimeout(timer); fail(err); });
    });
    // A failed start must not wedge later retries on the same client.
    this.startPromise.catch(() => { this.startPromise = null; });
    return this.startPromise;
  }

  _onData(chunk) {
    this.buffer += this.decoder.write(chunk);
    if (this.buffer.length > 5 * 1024 * 1024) { this._kill(); return; }
    let idx;
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch (_) { continue; }
      if (msg.id != null && this.pending.has(msg.id)) {
        const { resolve, reject, timer } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(timer);
        if (msg.error) reject(new Error('MCP error ' + (msg.error.code || '') + ': ' + (msg.error.message || 'unknown error')));
        else resolve(msg.result);
      }
      // Server notifications/requests are ignored: DevDeck is the client.
    }
  }

  _rejectAll(err) {
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(err); }
    this.pending.clear();
  }

  _request(method, params, timeoutMs) {
    if (!this.child) return Promise.reject(new Error('MCP client is not started.'));
    const id = this.nextId++;
    const timeout = timeoutMs || DEFAULT_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('MCP request "' + method + '" timed out after ' + timeout + 'ms.'));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params: params || {} }) + '\n');
      } catch (err) { clearTimeout(timer); this.pending.delete(id); reject(err); }
    });
  }

  _notify(method, params) {
    if (!this.child) return;
    try { this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params: params || {} }) + '\n'); } catch (_) { /* ignore */ }
  }

  async listTools(timeoutMs) {
    if (!this.initialized) await this.start(timeoutMs);
    const result = await this._request('tools/list', {}, timeoutMs);
    const tools = (result && Array.isArray(result.tools)) ? result.tools : [];
    return tools.filter((t) => t && typeof t.name === 'string').map((t) => ({ name: t.name, description: t.description || '', inputSchema: t.inputSchema || {} }));
  }

  async callTool(name, args, timeoutMs) {
    if (!name || typeof name !== 'string') throw new Error('MCP tool needs a name.');
    if (!this.initialized) await this.start(timeoutMs);
    const result = await this._request('tools/call', { name, arguments: args || {} }, timeoutMs);
    return result || {};
  }

  stop() { this._kill(); this.initialized = false; this.startPromise = null; }
  _kill() {
    if (this.child) { try { this.child.kill(); } catch (_) {} this.child = null; }
    this._rejectAll(new Error('MCP client stopped.'));
  }
}

// Convenience: list tools from a server config, then stop. Used by
// main.js IPC and by tests.
async function listToolsFrom(server, timeoutMs) {
  const client = new McpClient(server);
  try { await client.start(timeoutMs); return await client.listTools(timeoutMs); }
  finally { client.stop(); }
}

async function callToolOn(server, name, args, timeoutMs) {
  const client = new McpClient(server);
  try { await client.start(timeoutMs); return await client.callTool(name, args, timeoutMs); }
  finally { client.stop(); }
}

module.exports = { McpClient, listToolsFrom, callToolOn, MCP_PROTOCOL_VERSION, DEFAULT_TIMEOUT_MS, minimalEnv, CLIENT_VERSION };

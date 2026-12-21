// DevDeck as an MCP server — src/mcp-server.js (v1.0).
//
// A minimal, honest MCP server over stdio JSON-RPC 2.0, so an external
// agent (Cursor, VS Code, Claude Code, …) can drive DevDeck's *read*
// tools. Run it with:
//   node src/mcp-server.js
//   DEVDECK_MCP_TOKEN=<bridge token> node src/mcp-server.js
//
// What it exposes:
//  - tools/list: system-info, list-files (read-only).
//  - tools/call for those two tools only.
//
// What it deliberately does NOT expose:
//  - Any write, delete, or shell-command tool. Writes need a human
//    approving them in DevDeck itself; an MCP client cannot approve
//    on the user's behalf. If a write tool is ever added, it must go
//    through the same approval flow as the bridge — that is roadmap,
//    not shipped, and this file says so.
//  - No API key, no pairing code, no bridge token in tool results.
//
// Auth: if DEVDECK_MCP_TOKEN is set, the client must send it as
// `arguments.token` on every tools/call (it is stripped from the
// result and never logged). Without the env var, the server only
// serves requests from the local machine (stdio is local by nature)
// and still only exposes read tools inside the allowed folders.
// Allowed folders come from DEVDECK_ALLOWED_FOLDERS (semicolon-
// separated on Windows, colon-separated elsewhere); default is the
// user's Desktop and Documents.
//
// Usage in an MCP client config (example):
//   { "command": "node", "args": ["C:\\path\\to\\devdeck\\src\\mcp-server.js"],
//     "env": { "DEVDECK_MCP_TOKEN": "<token>" } }
const readline = require('readline');
const path = require('path');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');
const policy = require('./pc-policy');

const MCP_PROTOCOL_VERSION = '2024-11-05';

// One shared version source (package.json), not a literal —
// the version literal here drifted five releases behind.
let SERVER_VERSION = '';
try { SERVER_VERSION = require('../package.json').version || ''; } catch { SERVER_VERSION = ''; }

// v1.8.0: constant-time token comparison. The old `!==` leaked
// timing information about the expected token (low risk — local
// stdio — but there is no reason to keep it).
function tokensEqual(a, b) {
  const x = String(a || '');
  const y = String(b || '');
  if (!x || x.length !== y.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(x), Buffer.from(y)); } catch { return false; }
}

function allowedFolders() {
  const raw = process.env.DEVDECK_ALLOWED_FOLDERS || '';
  const sep = process.platform === 'win32' ? ';' : ':';
  const list = raw.split(sep).map((s) => s.trim()).filter(Boolean);
  if (list.length) return list;
  const out = [];
  try { out.push(path.join(os.homedir(), 'Desktop')); } catch (_) {}
  try { out.push(path.join(os.homedir(), 'Documents')); } catch (_) {}
  return out.filter(Boolean);
}

const TOOLS = [
  { name: 'system-info', description: 'Read-only system info (platform, user, allowed folders). No writes.', inputSchema: { type: 'object', properties: {} } },
  { name: 'list-files', description: 'List files inside an allowed folder. Read-only.', inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Folder inside an allowed folder' } }, required: ['path'] } }
];

function toolResultText(text) {
  return { content: [{ type: 'text', text: String(text) }] };
}

function callTool(name, args) {
  const a = args || {};
  if (name === 'system-info') {
    return toolResultText(JSON.stringify({
      platform: process.platform, arch: os.arch(), release: os.release(),
      hostname: os.hostname(), allowedFolders: allowedFolders()
    }, null, 2));
  }
  if (name === 'list-files') {
    const check = policy.checkAllowed(a.path, { allowedFolders: allowedFolders() });
    if (!check.ok) throw new Error(check.error);
    const entries = fs.readdirSync(check.resolved, { withFileTypes: true }).map((e) => ({
      name: e.name, isDirectory: e.isDirectory(), isFile: e.isFile(), path: path.join(check.resolved, e.name)
    }));
    return toolResultText(JSON.stringify({ path: check.resolved, entries }, null, 2));
  }
  throw new Error('Unknown tool: ' + name + '. DevDeck MCP server only exposes: ' + TOOLS.map((t) => t.name).join(', ') + '. Writes are not exposed — they need approval in DevDeck itself.');
}

function handleMessage(msg) {
  const isRequest = msg && msg.id != null && typeof msg.method === 'string';
  if (!isRequest) return null; // notifications: ignore
  const respond = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id: msg.id, error: { code, message } });
  try {
    if (msg.method === 'initialize') {
      return respond({ protocolVersion: MCP_PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: 'DevDeck', version: SERVER_VERSION } });
    }
    if (msg.method === 'tools/list') return respond({ tools: TOOLS });
    if (msg.method === 'tools/call') {
      const params = msg.params || {};
      // Token auth, when configured. The token is never echoed back.
      const expected = process.env.DEVDECK_MCP_TOKEN || '';
      if (expected) {
        const supplied = String((params.arguments && params.arguments.token) || '');
        if (!tokensEqual(supplied, expected)) return fail(-32001, 'Missing or incorrect DEVDECK_MCP_TOKEN.');
        if (params.arguments) delete params.arguments.token;
      }
      try { return respond(callTool(params.name, params.arguments || {})); }
      catch (err) { return fail(-32000, err.message); }
    }
    return fail(-32601, 'Method not found: ' + msg.method);
  } catch (err) {
    return fail(-32603, 'Internal error: ' + err.message);
  }
}

if (require.main === module) {
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch (_) { return; }
    const out = handleMessage(msg);
    if (out) process.stdout.write(JSON.stringify(out) + '\n');
  });
}

module.exports = { handleMessage, callTool, TOOLS, allowedFolders, MCP_PROTOCOL_VERSION, tokensEqual, SERVER_VERSION };

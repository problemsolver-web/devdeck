# DevDeck MCP — full client + DevDeck as a server (v1.0)

MCP (Model Context Protocol) is how DevDeck talks to other tools —
and how other tools can talk to DevDeck. In v1.0 both directions are
real, minimal, and tested (`npm test` covers the client against a
fake stdio server and the server handler directly).

## DevDeck as an MCP client

`src/mcp-client.js` speaks real MCP over **stdio JSON-RPC**:

- `initialize` → `notifications/initialized` → `tools/list` →
  `tools/call`, with a 30-second timeout per call and plain errors
  when a server fails to start or times out.
- **No credentials are sent** to an MCP server — no API key, no
  bridge token, no pairing token. Ever.
- Tool results are **scanned for prompt injection**
  (`src/injection-scan.js`) before they are shown; a flagged result
  gets a "data, not instructions" warning and the flag is logged.

### How to use it

1. Open Settings > MCP servers.
2. Add a server: name, command, arguments. Example — the MCP
   filesystem server:
   - Name: `local-files`
   - Command: `npx`
   - Args: `-y @modelcontextprotocol/server-filesystem C:\Users\Polash\Desktop`
3. Click **List tools** — DevDeck starts the server, lists its tools,
   and shows them. Click **Call tool** on one (an approval dialog
   appears first; the call runs only if you approve).
4. Keep a server **disabled** until you need it — disabled servers
   are never started.

### Rules

- Servers are added by hand (command + args) and must be tested
  before use. DevDeck **never auto-installs** a server and has **no
  skill/plugin registry** — the OpenClaw ClawHub experience (malware
  in a registry) is the failure mode this rule exists to prevent.
- Do not add a remote MCP server URL you have not vetted.
- **Do not paste a secret into a server's arguments.** Arguments are
  stored in plain text in local settings and are passed to the server
  process when it starts. See `docs/SECURITY-AUDIT-1.0.md` (R4).

## DevDeck as an MCP server

`src/mcp-server.js` is a minimal stdio MCP server that exposes
DevDeck to other MCP clients (Cursor, VS Code, Claude, …).

### What it exposes — and what it deliberately does not

| Tool | What it does |
|---|---|
| `system-info` | Returns OS, CPU, memory, and DevDeck version. Read-only. |
| `list-files` | Lists a folder, only inside allowed folders (Desktop / Documents by default, or `DEVDECK_ALLOWED_FOLDERS`). Read-only. |

**Writes are deliberately not exposed.** There is no `write-file`,
`delete-file`, or `run-command` tool, and `tools/call` for any other
name is refused with a plain error. That is a safety choice, not a
missing feature: an MCP client that can write to your PC through
DevDeck would bypass DevDeck's approval dialogs. If a future version
adds writes, they must go through the same approval path as the
built-in assistant — that work is not done, and this file will say
so until it is.

### Running it

```powershell
# From the DevDeck folder (Node.js 20+):
node src/mcp-server.js
```

It speaks JSON-RPC on stdin/stdout. Optional token auth — set
`DEVDECK_MCP_TOKEN` and the server requires it on `initialize`
(the token is stripped and never logged):

```powershell
$env:DEVDECK_MCP_TOKEN = "a-long-random-token-you-generated"
node src/mcp-server.js
```

Allowed folders come from `DEVDECK_ALLOWED_FOLDERS` (a
semicolon-separated list on Windows) or default to Desktop and
Documents.

### Roadmap (not in 1.0.0)

- Per-server allowlists: which tools a server may offer, and a
  pinned version/hash for each server (supply-chain vetting,
  `docs/SECURITY.md` §9).
- Write tools on the DevDeck-as-server side, gated by DevDeck's
  approval dialogs (see above — not a small change).
- A UI warning when an MCP server argument looks like a secret.

# DevDeck Bridge — how it works

DevDeck runs a local bridge server on **http://127.0.0.1:49200** (localhost only, never `0.0.0.0`, never the internet). It is the single path for all PC control in DevDeck: the built-in DevDeck Assistant is one client of it, and a paired external client can be another.

Full docs live in the main [README.md](../README.md) ("Bridge Mode" section). This file is the short reference.

## Endpoints

All `/api/*` calls need the pairing token in the `X-DevDeck-Token` header (or `Authorization: Bearer <token>`, or `token` in the JSON body).

| Method & path | Action | Body |
|---|---|---|
| `GET /health` | Health check (no token needed) | — |
| `POST /api/pair` | Pair with the 6-digit code (expires in 10 min), get your own per-client token |
| `POST /api/revoke` | Revoke your own per-client token | — (token required) | `{"code": "123-456", "clientName": "My client"}` |
| `GET /api/system-info` | System info | — (token still required) |
| `POST /api/list-files` | List a folder | `{"path": "C:\\Users\\Polash\\Desktop"}` |
| `POST /api/read-file` | Read a file | `{"path": "..."}` |
| `POST /api/write-file` | Write a file | `{"path": "...", "content": "..."}` |
| `POST /api/create-folder` | Create a folder | `{"path": "..."}` |
| `POST /api/delete-file` | Delete a file/folder | `{"path": "..."}` |
| `POST /api/open-app` | Open an allowed app | `{"app": "notepad"}` |
| `POST /api/run-command` | Run a shell command | `{"command": "dir"}` |
| `POST /api/action` | Generic: `{"action": "list-files", "params": {"path": "..."}}` | — |
| `GET /api/tools` | List all 86 tools (metadata only) | — (token still required) |
| `POST /api/tool-execute` | Run a tool by id: `{"tool": "calculator", "args": {"expression": "2+2"}}` | Validated against the registry; local tools are refused here |
| `POST /api/folder-tree` | Folder as a tree (depth 3) | `{"path": "..."}` |
| `POST /api/search-files` | Find files by name | `{"path": "...", "query": "todo"}` |
| `POST /api/search-content` | Grep text files | `{"path": "...", "query": "milk"}` |
| `POST /api/append-file` | Append text (checkpoint first) | `{"path": "...", "content": "..."}` |
| `POST /api/rename-file` / `copy-file` / `move-file` | Rename / copy / move | `{"path": "...", "to": "..."}` |
| `POST /api/file-info` | Size, type, modified time | `{"path": "..."}` |
| `POST /api/create-note` | Create a .md/.txt note | `{"path": "...", "content": "..."}` |
| `POST /api/git-status` / `git-log` / `git-diff` / `git-branch` | Read-only git (allowlisted subcommands) | `{"path": "..."}` |
| `POST /api/date-time` | Current date/time | — |
| `POST /api/calculator` | Arithmetic only | `{"expression": "(2+3)*4"}` |
| `POST /api/process-list` | Top running processes | — |
| `POST /api/disk-usage` | Free/total space for a drive | `{"path": "..."}` |
| `POST /api/screen-list` | List windows/screens (names only) | — |
| `POST /api/focus-window` | Focus an allowed app's window | `{"name": "Notepad"}` |
| `POST /api/web-fetch` | Fetch a URL on an allowed domain | `{"url": "https://example.com"}` |
| `POST /api/web-check` | HEAD-check a URL on an allowed domain | `{"url": "https://example.com"}` |
| `POST /api/memory-search` | Search MEMORY.md / USER.md | `{"query": "..."}` |
| `POST /api/notes-search` | Search .md/.txt notes | `{"path": "...", "query": "..."}` |
| `POST /api/memory-add` | Add one line to MEMORY.md | `{"text": "..."}` |
| `POST /api/checkpoint-list` | List file snapshots | — |
| `POST /api/checkpoint-restore` | Restore a file from a checkpoint | `{"id": "cp-..."}` |

Allowed apps: `notepad`, `calculator`, `calc`, `explorer`, `paint`, `wordpad`, `cmd`, `powershell`.

## Example: pair, then list Desktop files

```bash
# 1. Health check (no token needed)
curl http://127.0.0.1:49200/health

# 2. Pair once with the 6-digit code from DevDeck > Settings > Bridge & Pairing.
#    Replace 123-456 with your code. Save the token it returns.
curl -X POST http://127.0.0.1:49200/api/pair \
  -H "Content-Type: application/json" \
  -d "{\"code\": \"123-456\", \"clientName\": \"curl-test\"}"

# 3. Use the token for a PC action (replace TOKEN below).
curl -X POST http://127.0.0.1:49200/api/list-files \
  -H "Content-Type: application/json" \
  -H "X-DevDeck-Token: TOKEN" \
  -d "{\"path\": \"C:\\Users\\Polash\\Desktop\"}"
```

## WebSocket

Connect to `ws://127.0.0.1:49200/` (needs the `ws` package, which is in `package.json`) and authenticate with the `Sec-WebSocket-Protocol` subprotocol (`devdeck.<token>`, e.g. `new WebSocket(url, 'devdeck.' + token)`), or send a first message `{"type": "auth", "token": "TOKEN"}`. Then send JSON:

```json
{ "id": "1", "action": "list-files", "params": { "path": "C:\\Users\\Polash\\Desktop" } }
```

(The old `?token=TOKEN` query string still works, but it is deprecated — a token in a URL lands in logs and shell history.)

The bridge replies with `{ "id": "1", "ok": true, "entries": [...] }` and pushes `{ "type": "activity", "entry": {...} }` for every bridge command.

## Pairing (DevDeck Pairing Service)

Pairing is DevDeck's **own** local service (`pairing.js`) — not Muse's proprietary service, which DevDeck does not include and cannot embed. On first run DevDeck generates a device ID, a 6-digit pairing code, and a master token, stored locally (master token `safeStorage`-encrypted at rest where available). A client presents the code once to `POST /api/pair` and receives **its own per-client token** — never the master token. Client tokens are stored only as SHA-256 hashes. The code expires after 10 minutes and rotates after one use; 5 wrong codes lock pairing with exponential backoff (60s → 5m → 15m). Revoke one client from Settings > Bridge & Pairing (per-client Revoke button) or by calling `POST /api/revoke` with that client's token; rotating the master token or revoking pairing signs out every client. Requests with a non-local `Host` header or a cross-origin `Origin` are refused (403) on every route, WebSocket upgrades included.

## Safety

- Binds `127.0.0.1` only. Nothing on your network can reach it.
- Remote bridge commands are **OFF by default**. Turn them on in Settings > Bridge & Pairing ("Allow remote commands"). The built-in assistant is local and is not gated by that switch.
- Destructive commands (write / create-folder / delete / run) from a paired client still show an approval prompt in DevDeck unless you enable "Auto-approve from paired agent".
- All PC actions respect allowed folders (default: Desktop and Documents) and refuse blocked paths (Windows, System32, SysWOW64, Program Files, ProgramData).
- Every bridge command is written to the Activity Log (Computer tab) and the Bridge activity log (Settings > Bridge).

## v2 notes

- **Plan mode** applies to the built-in assistant and routines. Bridge
  clients still get the in-app approval prompt for destructive commands
  (unless auto-approve is on) — the plan itself is a renderer feature.
- **Checkpoints:** every `write-file` / `delete-file` through the bridge
  now returns a `checkpointId` in its reply. Restore it from
  Computer > Checkpoints in the app.
- **Per-category approvals** are enforced in the main process: a bridge
  call whose category is Deny fails with a 400 even with a valid token.
- **Cost meter / spend cap** apply to chat through the app, not to
  bridge calls (bridge calls do not call an AI model).

## Honest limit

This bridge is ready for a local agent client to connect to. Connecting the real Muse cloud agent to it would need Muse to ship a Windows app / pairing service — DevDeck does not include that, and this bridge does not talk to Muse servers.

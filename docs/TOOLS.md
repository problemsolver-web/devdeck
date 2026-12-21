# DevDeck tools — v1.8.0

DevDeck 1.8.0 ships **86 tools**. This table is generated from `src/tools.js` — the registry is the source of truth, so this file cannot drift from the app. Regenerate it with `node scripts/gen-tools-doc.js`.

Every tool goes through the single PC execution path in `main.js` (`executePcAction`), so the same checks apply as to a chat PC task: allowed folders, the hard blocklist (Windows / System32 / Program Files / ProgramData), per-category approvals (default-deny), sandbox mode, and the control Pause. No tool bypasses them. Turn a tool off in the Tools view and Deck refuses it.

Use a tool from Chat: `tool: calculator {"expression": "2+2"}`, or say "list tools". High-risk tools show the approval dialog first.

## The tools

| ID | Name | Category | Risk | Runs | What it does |
|---|---|---|---|---|---|
| list-files | List files | files | low | bridge / IPC | List files and folders inside an allowed folder. |
| folder-tree | Folder tree | files | low | bridge / IPC | Show a folder as a tree (depth 3, max 200 entries). |
| search-files | Search files by name | files | low | bridge / IPC | Find files by name (substring) under an allowed folder. |
| search-content | Search file contents | files | low | bridge / IPC | Grep text files (≤100 KB each) under an allowed folder. |
| search-code | Search code (regex) | files | low | bridge / IPC | Search code with a regex, context lines, and file-type filters. Read-only; returns file + line + snippet. |
| read-log | Read log tail | files | low | bridge / IPC | Read the last N lines of a log/text file and extract file:line references from stack traces. Read-only; log content is injection-scanned like any file read. |
| read-file | Read file | files | low | bridge / IPC | Read a text file (≤200 KB). Content is injection-scanned. |
| write-file | Write file | files | high | bridge / IPC | Create or overwrite a text file. Snapshots a checkpoint first. |
| append-file | Append to file | files | medium | bridge / IPC | Append text to a file. Snapshots a checkpoint first. |
| create-folder | Create folder | files | medium | bridge / IPC | Create a folder (and parents) inside an allowed folder. |
| delete-file | Delete file or folder | files | high | bridge / IPC | Delete a file or folder. Never deletes an allowed root folder. |
| rename-file | Rename file | files | medium | bridge / IPC | Rename a file or folder within allowed folders. |
| copy-file | Copy file | files | medium | bridge / IPC | Copy a file to a new path inside allowed folders. |
| move-file | Move file | files | high | bridge / IPC | Move a file. Snapshots a checkpoint of the source first. |
| file-info | File info | files | low | bridge / IPC | Size, type, and modified time for a file or folder. |
| create-note | Create note | files | low | bridge / IPC | Create a .md/.txt note with the given text. |
| git-status | Git status | git | low | bridge / IPC | Short git status for a repo inside an allowed folder. |
| git-log | Git log | git | low | bridge / IPC | Last 20 commits (one line each) for a repo. |
| git-diff | Git diff (stat) | git | low | bridge / IPC | Diff summary (files changed) for uncommitted work. |
| git-branch | Git branch | git | low | bridge / IPC | Current branch and local branch list for a repo. |
| git-add | Git add | git | medium | bridge / IPC | Stage files in a repo (git add -A, or the files you name). |
| git-commit | Git commit | git | high | bridge / IPC | Commit staged changes. Message max 500 chars. Snapshots the repo state first. |
| git-branch-create | Git create branch | git | medium | bridge / IPC | Create and switch to a new branch (git checkout -b). Branch names are validated. |
| git-checkout | Git checkout | git | medium | bridge / IPC | Switch to an existing branch or commit. |
| git-merge | Git merge | git | high | bridge / IPC | Merge a branch into the current one. A conflict is reported, never auto-resolved. |
| system-info | System info | system | low | bridge / IPC | OS, CPU, memory, user, and allowed folders. |
| date-time | Date & time | system | low | bridge / IPC | Current local date/time, ISO, and timezone. |
| calculator | Calculator | system | low | bridge / IPC | Evaluate arithmetic: + - * / % ^ and ( ). No code runs. |
| process-list | Process list | system | low | bridge / IPC | Top running processes (name + PID, max 50). |
| disk-usage | Disk usage | system | low | bridge / IPC | Free/total space for the drive holding a folder. |
| open-path | Open file/folder | system | medium | bridge / IPC | Open a file or folder with its default Windows app. |
| json-parse | Parse JSON | system | low | bridge / IPC | Parse JSON text and report whether it is valid (and the top-level type). |
| json-query | Query JSON | system | low | bridge / IPC | Read a value from JSON text by dot path, e.g. "user.name". |
| yaml-parse | Parse YAML | system | low | bridge / IPC | Parse simple YAML (key: value maps, nested maps, lists). Tiny parser — anchors and block scalars are refused, not mis-parsed. |
| csv-analyze | Analyse CSV | system | low | bridge / IPC | Rows/columns of a CSV file, with min/max/mean for numeric columns. |
| image-info | Image info | system | low | bridge / IPC | Dimensions and format of a PNG or JPEG file, from header bytes only. |
| hash-file | Hash file (SHA-256) | system | low | bridge / IPC | SHA-256 hash of a file, inside an allowed folder. |
| base64-encode | Base64 encode | system | low | bridge / IPC | Encode text as base64. |
| base64-decode | Base64 decode | system | low | bridge / IPC | Decode base64 text back to plain text. |
| url-encode | URL encode | system | low | bridge / IPC | Percent-encode text for a URL. |
| url-decode | URL decode | system | low | bridge / IPC | Decode percent-encoded URL text. |
| uuid-generate | Generate UUID | system | low | bridge / IPC | Generate a random UUID (v4). |
| random-password | Random password | system | low | bridge / IPC | Generate a random password with crypto (letters, digits, symbols). Length 8–128, default 16. |
| process-kill | Kill process | system | high | bridge / IPC | Kill a process by name — allowlisted names only (e.g. notepad.exe on Windows, sleep on Linux). Asks for approval. |
| env-inspect | Inspect environment | system | low | bridge / IPC | List environment variable NAMES only. Values are never returned. |
| env-var-get | Get env var | system | low | bridge / IPC | Get one environment variable. The value is returned only for a small safe allowlist; anything else comes back redacted. |
| uptime | Uptime | system | low | bridge / IPC | How long this PC (and DevDeck) has been up. |
| memory-usage | Memory usage | system | low | bridge / IPC | Total/free/used memory for this PC. |
| cpu-usage | CPU usage | system | low | bridge / IPC | CPU model, core count, and 1-minute load average. |
| file-watch-info | File watch info | system | low | bridge / IPC | What DevDeck is watching: scheduled routines and their paths. DevDeck has no live file watcher — this says so. |
| clipboard-read | Read clipboard | system | medium | bridge / IPC | Read the Windows clipboard text (PowerShell Get-Clipboard). Windows only — honest error elsewhere. |
| run-tests | Run tests | system | high | bridge / IPC | Run a project's tests: npm test when package.json has a test script, else pytest. 60 s timeout, returns pass/fail counts. |
| lint-run | Lint / format code | system | medium | bridge / IPC | Run the project's own linter/formatter (ESLint, Prettier, Ruff, Black, flake8, gofmt), detected from its config. Lint is a read-only report; format rewrites files (checkpoint first). Asks for approval in both modes because the same tool can rewrite files — the approval card shows the exact command. DevDeck never installs a linter. |
| diff-files | Diff two files | files | low | bridge / IPC | Line-level diff of two text files: added and removed lines. |
| open-app | Open app | apps | medium | bridge / IPC | Open an allowed app (Notepad, Calculator, Paint, …). |
| screen-list | List screens & windows | apps | low | bridge / IPC | List open windows and screens (names only — no capture without approval). |
| list-windows | List windows | apps | low | bridge / IPC | List open windows only (no screens, no capture). |
| focus-window | Focus window | apps | medium | bridge / IPC | Bring an allowed app's window to the front. Sensitive apps are refused. |
| run-command | Run shell command | apps | high | bridge / IPC | Run a shell command (30 s timeout). Hard-blocked commands are refused. |
| web-fetch | Fetch a web page | web | high | bridge / IPC | Fetch a URL as text (≤200 KB). Only domains you allow in Settings. |
| web-check | Check a URL is up | web | medium | bridge / IPC | HEAD request to a URL on an allowed domain. No body is downloaded. |
| web-fetch-text | Fetch page as text | web | high | bridge / IPC | Fetch a URL on an allowed domain and return readable text (tags stripped). |
| api-request | Send an API request | web | high | bridge / IPC | Send an HTTP request (GET/POST/PUT/PATCH/DELETE) to a URL on an allowed domain and save it to local history (auth headers redacted). Always asks for approval. |
| memory-search | Search memory | memory | low | bridge / IPC | Search DevDeck's plain-text memory (MEMORY.md / USER.md). |
| notes-search | Search notes | memory | low | bridge / IPC | Search .md/.txt notes under an allowed folder. |
| memory-add | Remember this | memory | low | bridge / IPC | Add one line to MEMORY.md (the user asked for it — no silent writes). |
| routine-list | List routines | routines | low | local (renderer) | List your saved routines (name, steps, schedule). |
| routine-run | Run routine | routines | medium | local (renderer) | Run a saved routine by name (its steps still ask for approval). |
| skill-list | List built-in skills | routines | low | local (renderer) | List DevDeck's curated built-in skills. |
| timer-set | Set a timer | routines | low | bridge / IPC | Set an in-memory reminder timer (label + seconds). It fires once and is listed until then. |
| list-timers | List timers | routines | low | bridge / IPC | List pending and fired reminder timers. |
| zip-create | Create archive | files | medium | bridge / IPC | Archive a file/folder: .zip when the zip binary exists, otherwise .tar.gz via tar. The result names the format used. |
| apply-patch | Apply patch | files | high | bridge / IPC | Apply a unified diff to a file (checkpoint first). Uses the patch binary when present, else DevDeck's small built-in applier. |
| preview-changes | Preview multi-file changes | files | medium | bridge / IPC | Assemble a multi-file change set into one preview (unified diff per file) and check each patch applies cleanly. Applies nothing — applying uses apply-patch per file, each approval-gated. |
| mcp-list-tools | List MCP tools | integrations | low | local (renderer) | List the tools of a configured local MCP server. |
| mcp-call-tool | Call an MCP tool | integrations | high | local (renderer) | Call a tool on a local MCP server. Result is injection-scanned. |
| github-list-repos | GitHub: list repos | integrations | low | bridge / IPC | List your GitHub repositories (up to 50, most recently updated). |
| github-list-issues | GitHub: list issues | integrations | low | bridge / IPC | List open issues for a repo (pull requests filtered out). |
| github-list-prs | GitHub: list pull requests | integrations | low | bridge / IPC | List open pull requests for a repo. |
| github-create-issue | GitHub: create issue | integrations | high | bridge / IPC | Create an issue in a repo. Needs approval and a token. |
| github-comment-issue | GitHub: comment on issue | integrations | high | bridge / IPC | Post a comment on an issue. Needs approval and a token. |
| github-pr-diff | GitHub: PR diff | integrations | low | bridge / IPC | Fetch a pull request as a unified diff (up to 200 KB). |
| review-pr | Review a pull request | integrations | medium | bridge / IPC | Fetch a PR diff and assemble it file-by-file with line numbers for review. Read-only; posting a review comment uses github-comment-issue, which always asks for approval. Never approves or merges a PR. |
| checkpoint-list | List checkpoints | safety | low | bridge / IPC | List file snapshots DevDeck took before edits/deletes. |
| checkpoint-restore | Restore checkpoint | safety | high | bridge / IPC | Restore a file from a checkpoint snapshot. |
| cost-report | Cost report | safety | low | local (renderer) | Session tokens, spend, and spend cap for this session. |

## Risk levels

- **low** — reads only (list, search, git status/log/diff, system info). Runs without asking (Read is Allow by default).
- **medium** — changes something small or opens an app (append, rename, copy, open app, focus window, web-check). Asks unless you set the category to Allow.
- **high** — destructive or network (write, delete, move, run command, web-fetch, MCP call, checkpoint restore, git commit/merge, GitHub writes, process kill, run tests, apply patch). Always shows the approval dialog first, and takes a checkpoint where a file is involved.

## Notes

- **Git tools are no longer read-only.** 1.2.0 adds `git-add`, `git-commit`, `git-branch-create`, `git-checkout`, and `git-merge`. Only those fixed subcommands run, via `execFile` (no shell). Branch names are validated (letters, digits, `. _ / -` only); commit messages are non-empty and max 500 chars. Commit and merge snapshot the repo working tree (checkpoints) and record HEAD first. A merge conflict is reported with the conflicted files listed — DevDeck **never auto-resolves a conflict**. There is still no clone, push, or pull tool.
- **GitHub is a real integration now.** `github-list-repos`, `github-list-issues`, `github-list-prs`, `github-create-issue`, `github-comment-issue`, `github-pr-diff` call the GitHub REST API (`src/github.js`). The token comes from the `GITHUB_TOKEN` environment variable only — DevDeck never stores it and never logs it (errors are redacted). Reads need Network allowed; writes need approval.
- **Web fetch is off by default.** The domain allowlist starts empty; add domains in Settings > Web fetch allowlist. Fetched pages are injection-scanned before Deck acts on them. `web-fetch-text` returns readable text with tags stripped.
- **Screen tools list only.** `screen-list` / `list-windows` return window and screen names — no screenshots, no capture. `focus-window` only focuses windows of allowed apps, by opening that app; DevDeck never injects mouse or keyboard input.
- **Local tools** (routine-list, routine-run, skill-list, mcp-list-tools, mcp-call-tool, cost-report) run in the DevDeck window, not through the bridge — they never leave the app.
- **Calculator** is arithmetic only (`+ - * / % ^ ( )`); it is a small parser, not `eval`.
- **YAML parsing is tiny on purpose.** `yaml-parse` handles flat `key: value` maps, nested maps, and lists. Anchors, aliases, and block scalars are refused with a plain error, not mis-parsed.
- **Archives.** `zip-create` makes a `.zip` when the `zip` binary exists, otherwise a `.tar.gz` via `tar` — the result names the format used. If neither binary exists, it fails with a plain error instead of pretending.
- **Patches.** `apply-patch` uses the `patch` binary when present, otherwise DevDeck's small built-in unified-diff applier (single-file, `@@` hunks). A diff it cannot apply fails without changing the file; a checkpoint is taken first either way.
- **Timers are in-memory.** `timer-set` / `list-timers` live only while DevDeck runs; a restart clears them.
- **Clipboard is Windows-only.** `clipboard-read` uses PowerShell `Get-Clipboard`; on Linux/macOS it returns an honest error.
- **Environment values are redacted by default.** `env-inspect` returns variable names only. `env-var-get` returns a value only for a small safe allowlist (`OS`, `NUMBER_OF_PROCESSORS`, `PROCESSOR_ARCHITECTURE`, `NODE_ENV`, `LANG`, `LC_ALL`, `TERM`); anything else comes back `[REDACTED]`.
- **No live file watcher.** `file-watch-info` reports the scheduled routines honestly and says DevDeck watches nothing in real time.
- **Developer tools (v1.5.0).** `review-pr` fetches a PR diff and assembles it file-by-file for review (read-only; posting uses `github-comment-issue`, approval-gated; nothing here approves or merges). `read-log` tails a log file and extracts file:line references; log content is injection-scanned. `search-code` is regex search with context lines and file-type filters. `preview-changes` assembles a multi-file change set into one preview and dry-runs each patch — it applies nothing; `apply-patch` does the applying, one approval per file. `lint-run` runs the project's own linter/formatter (ESLint, Prettier, Ruff, Black, flake8, gofmt) detected from its config; lint is a read-only report, format rewrites files after a checkpoint, and the tool asks for approval in both modes because the same tool can rewrite files. `api-request` sends an HTTP request to an allowlisted domain and saves it to `.devdeck/api-history.json` with auth headers redacted. The test-generation, error-fix, and commit-message workflows need no new tool — they are built-in skills (`Generate tests (run until green)`, `Draft a commit message`) that assemble the existing tools; see `docs/DEV-WORKFLOWS.md`.

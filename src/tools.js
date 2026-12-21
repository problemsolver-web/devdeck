// DevDeck tool registry — src/tools.js (v1.2.0).
//
// DevDeck now ships 86 tools (v1.2.0 had 80; v1.5.0 adds the six
// developer-features-pack tools: review-pr, read-log, lint-run,
// api-request, search-code, preview-changes).
// hard-coded in the renderer). Every tool here is metadata + validation
// only: the actual work happens in main.js through the single PC
// execution path (executePcAction), so every tool is checked against
// allowed folders, the hard blocklist, per-category approvals, the
// sandbox mode, and the control Pause — exactly like a chat PC task.
// No tool bypasses that path.
//
// A tool:
//   {
//     id: 'search-files',           // unique, kebab-case
//     name: 'Search files',         // shown in the Tools view
//     description: '…',             // one line, plain English
//     category: 'files',            // files | git | system | apps | web | memory | routines | integrations | safety
//     risk: 'low' | 'medium' | 'high',
//     action: 'search-files',       // main.js runPcAction case (or null for local tools)
//     execution: 'bridge' | 'local',// 'local' tools run in the renderer (routines, MCP UI, cost report)
//     requiresApproval: true/false, // high-risk tools always ask, even with "always allow" off —
//                                   // main.js asks the user itself (main-side approval flow);
//                                   // the renderer never approves on main's behalf.
//     enabledByDefault: true/false,
//     args: [{ name, required, type: 'string'|'number'|'object', description }]
//   }
//
// UMD: Node (require) and renderer (window.DevDeckTools).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DevDeckTools = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TOOLS = [
    // ---- Files (14) ----
    { id: 'list-files', name: 'List files', description: 'List files and folders inside an allowed folder.', category: 'files', risk: 'low', action: 'list-files', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Folder path, inside an allowed folder.' }] },
    { id: 'folder-tree', name: 'Folder tree', description: 'Show a folder as a tree (depth 3, max 200 entries).', category: 'files', risk: 'low', action: 'folder-tree', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Folder path, inside an allowed folder.' }] },
    { id: 'search-files', name: 'Search files by name', description: 'Find files by name (substring) under an allowed folder.', category: 'files', risk: 'low', action: 'search-files', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Folder to search under.' }, { name: 'query', required: true, type: 'string', description: 'File-name text to match.' }] },
    { id: 'search-content', name: 'Search file contents', description: 'Grep text files (≤100 KB each) under an allowed folder.', category: 'files', risk: 'low', action: 'search-content', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Folder to search under.' }, { name: 'query', required: true, type: 'string', description: 'Text to find inside files.' }] },
    { id: 'search-code', name: 'Search code (regex)', description: 'Search code with a regex, context lines, and file-type filters. Read-only; returns file + line + snippet.', category: 'files', risk: 'low', action: 'search-code', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Folder to search under.' }, { name: 'pattern', required: true, type: 'string', description: 'Regex pattern to match.' }, { name: 'extensions', required: false, type: 'string', description: 'Comma-separated file extensions, e.g. .js,.py (default: code/text files).' }, { name: 'context', required: false, type: 'number', description: 'Context lines around each match (default 3, max 10).' }] },
    { id: 'read-log', name: 'Read log tail', description: 'Read the last N lines of a log/text file and extract file:line references from stack traces. Read-only; log content is injection-scanned like any file read.', category: 'files', risk: 'low', action: 'read-log', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Log file, inside an allowed folder.' }, { name: 'lines', required: false, type: 'number', description: 'Lines from the end (default 100, max 1000).' }] },
    { id: 'read-file', name: 'Read file', description: 'Read a text file (≤200 KB). Content is injection-scanned.', category: 'files', risk: 'low', action: 'read-file', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'File path, inside an allowed folder.' }] },
    { id: 'write-file', name: 'Write file', description: 'Create or overwrite a text file. Snapshots a checkpoint first.', category: 'files', risk: 'high', action: 'write-file', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'File path, inside an allowed folder.' }, { name: 'content', required: false, type: 'string', description: 'Text to write.' }] },
    { id: 'append-file', name: 'Append to file', description: 'Append text to a file. Snapshots a checkpoint first.', category: 'files', risk: 'medium', action: 'append-file', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'File path, inside an allowed folder.' }, { name: 'content', required: true, type: 'string', description: 'Text to append.' }] },
    { id: 'create-folder', name: 'Create folder', description: 'Create a folder (and parents) inside an allowed folder.', category: 'files', risk: 'medium', action: 'create-folder', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Folder path to create.' }] },
    { id: 'delete-file', name: 'Delete file or folder', description: 'Delete a file or folder. Never deletes an allowed root folder.', category: 'files', risk: 'high', action: 'delete-file', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Path to delete, inside an allowed folder.' }] },
    { id: 'rename-file', name: 'Rename file', description: 'Rename a file or folder within allowed folders.', category: 'files', risk: 'medium', action: 'rename-file', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Current path.' }, { name: 'to', required: true, type: 'string', description: 'New path (same allowed folder tree).' }] },
    { id: 'copy-file', name: 'Copy file', description: 'Copy a file to a new path inside allowed folders.', category: 'files', risk: 'medium', action: 'copy-file', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Source file.' }, { name: 'to', required: true, type: 'string', description: 'Destination path.' }] },
    { id: 'move-file', name: 'Move file', description: 'Move a file. Snapshots a checkpoint of the source first.', category: 'files', risk: 'high', action: 'move-file', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Source file.' }, { name: 'to', required: true, type: 'string', description: 'Destination path.' }] },
    { id: 'file-info', name: 'File info', description: 'Size, type, and modified time for a file or folder.', category: 'files', risk: 'low', action: 'file-info', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'File or folder path.' }] },
    { id: 'create-note', name: 'Create note', description: 'Create a .md/.txt note with the given text.', category: 'files', risk: 'medium', action: 'create-note', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Note path ending in .md or .txt.' }, { name: 'content', required: false, type: 'string', description: 'Note text.' }] },
    // ---- Git (4) — read-only, allowlisted subcommands only ----
    { id: 'git-status', name: 'Git status', description: 'Short git status for a repo inside an allowed folder.', category: 'git', risk: 'low', action: 'git-status', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Repo folder, inside an allowed folder.' }] },
    { id: 'git-log', name: 'Git log', description: 'Last 20 commits (one line each) for a repo.', category: 'git', risk: 'low', action: 'git-log', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Repo folder.' }] },
    { id: 'git-diff', name: 'Git diff (stat)', description: 'Diff summary (files changed) for uncommitted work.', category: 'git', risk: 'low', action: 'git-diff', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Repo folder.' }] },
    { id: 'git-branch', name: 'Git branch', description: 'Current branch and local branch list for a repo.', category: 'git', risk: 'low', action: 'git-branch', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Repo folder.' }] },
    // ---- Git (5) — WRITE, v1.2.0. Fixed allowlisted subcommands only,
    // checkpoint-before-mutation, approval required, never auto-resolves
    // a merge conflict (a conflict returns ok:false + the files).
    { id: 'git-add', name: 'Git add', description: 'Stage files in a repo (git add -A, or the files you name).', category: 'git', risk: 'medium', action: 'git-add', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Repo folder.' }, { name: 'files', required: false, type: 'string', description: 'Space-separated file paths to stage; empty stages everything.' }] },
    { id: 'git-commit', name: 'Git commit', description: 'Commit staged changes. Message max 500 chars. Snapshots the repo state first.', category: 'git', risk: 'high', action: 'git-commit', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Repo folder.' }, { name: 'message', required: true, type: 'string', description: 'Commit message (non-empty, max 500 chars).' }] },
    { id: 'git-branch-create', name: 'Git create branch', description: 'Create and switch to a new branch (git checkout -b). Branch names are validated.', category: 'git', risk: 'medium', action: 'git-branch-create', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Repo folder.' }, { name: 'branch', required: true, type: 'string', description: 'New branch name: letters, digits, . _ / - only.' }] },
    { id: 'git-checkout', name: 'Git checkout', description: 'Switch to an existing branch or commit.', category: 'git', risk: 'medium', action: 'git-checkout', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Repo folder.' }, { name: 'branch', required: true, type: 'string', description: 'Branch name to switch to.' }] },
    { id: 'git-merge', name: 'Git merge', description: 'Merge a branch into the current one. A conflict is reported, never auto-resolved.', category: 'git', risk: 'high', action: 'git-merge', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Repo folder.' }, { name: 'branch', required: true, type: 'string', description: 'Branch name to merge in.' }] },
    // ---- System (6) ----
    { id: 'system-info', name: 'System info', description: 'OS, CPU, memory, user, and allowed folders.', category: 'system', risk: 'low', action: 'system-info', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [] },
    { id: 'date-time', name: 'Date & time', description: 'Current local date/time, ISO, and timezone.', category: 'system', risk: 'low', action: 'date-time', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [] },
    { id: 'calculator', name: 'Calculator', description: 'Evaluate arithmetic: + - * / % ^ and ( ). No code runs.', category: 'system', risk: 'low', action: 'calculator', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'expression', required: true, type: 'string', description: 'Arithmetic, e.g. "(12 + 8) * 3".' }] },
    { id: 'process-list', name: 'Process list', description: 'Top running processes (name + PID, max 50).', category: 'system', risk: 'low', action: 'process-list', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [] },
    { id: 'disk-usage', name: 'Disk usage', description: 'Free/total space for the drive holding a folder.', category: 'system', risk: 'low', action: 'disk-usage', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Any path on the drive to check.' }] },
    { id: 'open-path', name: 'Open file/folder', description: 'Open a file or folder with its default Windows app. Executable files (.exe, .msi, .bat, .ps1, …) are always refused — opening one would run it.', category: 'system', risk: 'high', action: 'open-path', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Path to open, inside an allowed folder.' }] },
    // ---- System data tools (22) — v1.2.0, pure compute / reads ----
    { id: 'json-parse', name: 'Parse JSON', description: 'Parse JSON text and report whether it is valid (and the top-level type).', category: 'system', risk: 'low', action: 'json-parse', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'text', required: true, type: 'string', description: 'JSON text to parse.' }] },
    { id: 'json-query', name: 'Query JSON', description: 'Read a value from JSON text by dot path, e.g. "user.name".', category: 'system', risk: 'low', action: 'json-query', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'text', required: true, type: 'string', description: 'JSON text.' }, { name: 'path', required: true, type: 'string', description: 'Dot path, e.g. "user.name".' }] },
    { id: 'yaml-parse', name: 'Parse YAML', description: 'Parse simple YAML (key: value maps, nested maps, lists). Tiny parser — anchors and block scalars are refused, not mis-parsed.', category: 'system', risk: 'low', action: 'yaml-parse', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'text', required: true, type: 'string', description: 'YAML text to parse.' }] },
    { id: 'csv-analyze', name: 'Analyse CSV', description: 'Rows/columns of a CSV file, with min/max/mean for numeric columns.', category: 'system', risk: 'low', action: 'csv-analyze', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'CSV file, inside an allowed folder.' }] },
    { id: 'image-info', name: 'Image info', description: 'Dimensions and format of a PNG or JPEG file, from header bytes only.', category: 'system', risk: 'low', action: 'image-info', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Image file, inside an allowed folder.' }] },
    { id: 'hash-file', name: 'Hash file (SHA-256)', description: 'SHA-256 hash of a file, inside an allowed folder.', category: 'system', risk: 'low', action: 'hash-file', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'File to hash.' }] },
    { id: 'base64-encode', name: 'Base64 encode', description: 'Encode text as base64.', category: 'system', risk: 'low', action: 'base64-encode', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'text', required: true, type: 'string', description: 'Text to encode.' }] },
    { id: 'base64-decode', name: 'Base64 decode', description: 'Decode base64 text back to plain text.', category: 'system', risk: 'low', action: 'base64-decode', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'text', required: true, type: 'string', description: 'Base64 text to decode.' }] },
    { id: 'url-encode', name: 'URL encode', description: 'Percent-encode text for a URL.', category: 'system', risk: 'low', action: 'url-encode', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'text', required: true, type: 'string', description: 'Text to encode.' }] },
    { id: 'url-decode', name: 'URL decode', description: 'Decode percent-encoded URL text.', category: 'system', risk: 'low', action: 'url-decode', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'text', required: true, type: 'string', description: 'URL-encoded text to decode.' }] },
    { id: 'uuid-generate', name: 'Generate UUID', description: 'Generate a random UUID (v4).', category: 'system', risk: 'low', action: 'uuid-generate', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [] },
    { id: 'random-password', name: 'Random password', description: 'Generate a random password with crypto (letters, digits, symbols). Length 8–128, default 16.', category: 'system', risk: 'low', action: 'random-password', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'length', required: false, type: 'number', description: 'Password length, 8–128 (default 16).' }] },
    { id: 'process-kill', name: 'Kill process', description: 'Kill a process by name — allowlisted names only (e.g. notepad.exe on Windows, sleep on Linux). Asks for approval.', category: 'system', risk: 'high', action: 'process-kill', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'name', required: true, type: 'string', description: 'Process name on the allowlist.' }] },
    { id: 'env-inspect', name: 'Inspect environment', description: 'List environment variable NAMES only. Values are never returned.', category: 'system', risk: 'low', action: 'env-inspect', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [] },
    { id: 'env-var-get', name: 'Get env var', description: 'Get one environment variable. The value is returned only for a small safe allowlist; anything else comes back redacted.', category: 'system', risk: 'low', action: 'env-var-get', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'name', required: true, type: 'string', description: 'Variable name, e.g. NUMBER_OF_PROCESSORS.' }] },
    { id: 'uptime', name: 'Uptime', description: 'How long this PC (and DevDeck) has been up.', category: 'system', risk: 'low', action: 'uptime', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [] },
    { id: 'memory-usage', name: 'Memory usage', description: 'Total/free/used memory for this PC.', category: 'system', risk: 'low', action: 'memory-usage', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [] },
    { id: 'cpu-usage', name: 'CPU usage', description: 'CPU model, core count, and 1-minute load average.', category: 'system', risk: 'low', action: 'cpu-usage', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [] },
    { id: 'file-watch-info', name: 'File watch info', description: 'What DevDeck is watching: scheduled routines and their paths. DevDeck has no live file watcher — this says so.', category: 'system', risk: 'low', action: 'file-watch-info', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [] },
    { id: 'clipboard-read', name: 'Read clipboard', description: 'Read the Windows clipboard text (PowerShell Get-Clipboard). Windows only — honest error elsewhere.', category: 'system', risk: 'medium', action: 'clipboard-read', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [] },
    { id: 'run-tests', name: 'Run tests', description: 'Run a project\'s tests: npm test when package.json has a test script, else pytest. 60 s timeout, returns pass/fail counts.', category: 'system', risk: 'high', action: 'run-tests', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Project folder, inside an allowed folder.' }, { name: 'timeout', required: false, type: 'number', description: 'Timeout in seconds, max 300 (default 60).' }] },
    { id: 'lint-run', name: 'Lint / format code', description: 'Run the project\'s own linter/formatter (ESLint, Prettier, Ruff, Black, flake8, gofmt), detected from its config. Lint is a read-only report; format rewrites files (checkpoint first). Asks for approval in both modes because the same tool can rewrite files — the approval card shows the exact command. DevDeck never installs a linter.', category: 'system', risk: 'medium', action: 'lint-run', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Project folder, inside an allowed folder.' }, { name: 'mode', required: false, type: 'string', description: '"lint" (default) or "format".' }] },
    { id: 'diff-files', name: 'Diff two files', description: 'Line-level diff of two text files: added and removed lines.', category: 'files', risk: 'low', action: 'diff-files', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'First file.' }, { name: 'other', required: true, type: 'string', description: 'Second file.' }] },
    // ---- Apps & screen (5) ----
    { id: 'open-app', name: 'Open app', description: 'Open an allowed app (Notepad, Calculator, Paint, …).', category: 'apps', risk: 'medium', action: 'open-app', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'app', required: true, type: 'string', description: 'App name, e.g. notepad.' }] },
    { id: 'screen-list', name: 'List screens & windows', description: 'List open windows and screens (names only — no capture without approval).', category: 'apps', risk: 'low', action: 'screen-list', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [] },
    { id: 'list-windows', name: 'List windows', description: 'List open windows only (no screens, no capture).', category: 'apps', risk: 'low', action: 'screen-list', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'type', required: false, type: 'string', description: 'Pass "window" to list windows only.' }] },
    { id: 'focus-window', name: 'Focus window', description: 'Bring an allowed app\'s window to the front. Sensitive apps are refused.', category: 'apps', risk: 'medium', action: 'focus-window', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'name', required: true, type: 'string', description: 'Window title or allowed app name.' }] },
    { id: 'run-command', name: 'Run shell command', description: 'Run a shell command (30 s timeout). Hard-blocked commands are refused.', category: 'apps', risk: 'high', action: 'run-command', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'command', required: true, type: 'string', description: 'Command to run, e.g. dir.' }] },
    // ---- Web (2) — allowlist domains, off by default ----
    { id: 'web-fetch', name: 'Fetch a web page', description: 'Fetch a URL as text (≤200 KB). Only domains you allow in Settings.', category: 'web', risk: 'high', action: 'web-fetch', execution: 'bridge', requiresApproval: true, enabledByDefault: false, args: [{ name: 'url', required: true, type: 'string', description: 'https:// URL on an allowed domain.' }] },
    { id: 'web-check', name: 'Check a URL is up', description: 'HEAD request to a URL on an allowed domain. No body is downloaded.', category: 'web', risk: 'medium', action: 'web-check', execution: 'bridge', requiresApproval: false, enabledByDefault: false, args: [{ name: 'url', required: true, type: 'string', description: 'https:// URL on an allowed domain.' }] },
    { id: 'web-fetch-text', name: 'Fetch page as text', description: 'Fetch a URL on an allowed domain and return readable text (tags stripped).', category: 'web', risk: 'high', action: 'web-fetch-text', execution: 'bridge', requiresApproval: true, enabledByDefault: false, args: [{ name: 'url', required: true, type: 'string', description: 'https:// URL on an allowed domain.' }] },
    { id: 'api-request', name: 'Send an API request', description: 'Send an HTTP request (GET/POST/PUT/PATCH/DELETE) to a URL on an allowed domain and save it to local history (auth headers redacted). Always asks for approval.', category: 'web', risk: 'high', action: 'api-request', execution: 'bridge', requiresApproval: true, enabledByDefault: false, args: [{ name: 'method', required: true, type: 'string', description: 'HTTP method: GET, POST, PUT, PATCH, or DELETE.' }, { name: 'url', required: true, type: 'string', description: 'https:// URL on an allowed domain.' }, { name: 'headers', required: false, type: 'object', description: 'Request headers as JSON (auth headers are redacted from history).' }, { name: 'body', required: false, type: 'string', description: 'Request body (max 100 KB).' }] },
    // ---- Memory, notes, routines (6) ----
    { id: 'memory-search', name: 'Search memory', description: 'Search DevDeck\'s plain-text memory (MEMORY.md / USER.md).', category: 'memory', risk: 'low', action: 'memory-search', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'query', required: true, type: 'string', description: 'Text to find in memory.' }] },
    { id: 'notes-search', name: 'Search notes', description: 'Search .md/.txt notes under an allowed folder.', category: 'memory', risk: 'low', action: 'notes-search', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Folder to search under.' }, { name: 'query', required: true, type: 'string', description: 'Text to find in notes.' }] },
    { id: 'memory-add', name: 'Remember this', description: 'Add one line to MEMORY.md (the user asked for it — no silent writes).', category: 'memory', risk: 'low', action: 'memory-add', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'text', required: true, type: 'string', description: 'One line to remember.' }] },
    { id: 'routine-list', name: 'List routines', description: 'List your saved routines (name, steps, schedule).', category: 'routines', risk: 'low', action: null, execution: 'local', requiresApproval: false, enabledByDefault: true, args: [] },
    { id: 'routine-run', name: 'Run routine', description: 'Run a saved routine by name (its steps still ask for approval).', category: 'routines', risk: 'medium', action: null, execution: 'local', requiresApproval: true, enabledByDefault: true, args: [{ name: 'name', required: true, type: 'string', description: 'Routine name.' }] },
    { id: 'skill-list', name: 'List built-in skills', description: 'List DevDeck\'s curated built-in skills.', category: 'routines', risk: 'low', action: null, execution: 'local', requiresApproval: false, enabledByDefault: true, args: [] },
    { id: 'timer-set', name: 'Set a timer', description: 'Set an in-memory reminder timer (label + seconds). It fires once and is listed until then.', category: 'routines', risk: 'low', action: 'timer-set', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'label', required: true, type: 'string', description: 'What the timer is for.' }, { name: 'seconds', required: true, type: 'number', description: 'Seconds until it fires (1–86400).' }] },
    { id: 'list-timers', name: 'List timers', description: 'List pending and fired reminder timers.', category: 'routines', risk: 'low', action: 'list-timers', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [] },
    // ---- Files: archive + patch (2) — v1.2.0 ----
    { id: 'zip-create', name: 'Create archive', description: 'Archive a file/folder: .zip when the zip binary exists, otherwise .tar.gz via tar. The result names the format used.', category: 'files', risk: 'medium', action: 'zip-create', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'File or folder to archive, inside an allowed folder.' }, { name: 'to', required: false, type: 'string', description: 'Output archive path (default: same name + .zip or .tar.gz).' }] },
    { id: 'apply-patch', name: 'Apply patch', description: 'Apply a unified diff to a file (checkpoint first). Uses the patch binary when present, else DevDeck\'s small built-in applier.', category: 'files', risk: 'high', action: 'apply-patch', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'File to patch, inside an allowed folder.' }, { name: 'patch', required: true, type: 'string', description: 'Unified diff text.' }] },
    { id: 'preview-changes', name: 'Preview multi-file changes', description: 'Assemble a multi-file change set into one preview (unified diff per file) and check each patch applies cleanly. Applies nothing — applying uses apply-patch per file, each approval-gated.', category: 'files', risk: 'medium', action: 'preview-changes', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'path', required: true, type: 'string', description: 'Project folder, inside an allowed folder.' }, { name: 'changes', required: true, type: 'object', description: 'Array of { path, patch } — one unified diff per file.' }] },
    // ---- Integrations / MCP (2) ----
    { id: 'mcp-list-tools', name: 'List MCP tools', description: 'List the tools of a configured local MCP server.', category: 'integrations', risk: 'low', action: null, execution: 'local', requiresApproval: false, enabledByDefault: true, args: [{ name: 'server', required: true, type: 'string', description: 'MCP server name (Settings > MCP servers).' }] },
    { id: 'mcp-call-tool', name: 'Call an MCP tool', description: 'Call a tool on a local MCP server. Result is injection-scanned.', category: 'integrations', risk: 'high', action: null, execution: 'local', requiresApproval: true, enabledByDefault: true, args: [{ name: 'server', required: true, type: 'string', description: 'MCP server name.' }, { name: 'tool', required: true, type: 'string', description: 'Tool name.' }, { name: 'args', required: false, type: 'object', description: 'Tool arguments as JSON.' }] },
    // ---- GitHub (6) — v1.2.0, real REST API via src/github.js.
    // Reads need Network allowed; writes need approval + a token
    // (GITHUB_TOKEN env var, never stored by DevDeck).
    { id: 'github-list-repos', name: 'GitHub: list repos', description: 'List your GitHub repositories (up to 50, most recently updated).', category: 'integrations', risk: 'low', action: 'github-list-repos', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [] },
    { id: 'github-list-issues', name: 'GitHub: list issues', description: 'List open issues for a repo (pull requests filtered out).', category: 'integrations', risk: 'low', action: 'github-list-issues', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'owner', required: true, type: 'string', description: 'Repo owner (user or org).' }, { name: 'repo', required: true, type: 'string', description: 'Repo name.' }] },
    { id: 'github-list-prs', name: 'GitHub: list pull requests', description: 'List open pull requests for a repo.', category: 'integrations', risk: 'low', action: 'github-list-prs', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'owner', required: true, type: 'string', description: 'Repo owner (user or org).' }, { name: 'repo', required: true, type: 'string', description: 'Repo name.' }] },
    { id: 'github-create-issue', name: 'GitHub: create issue', description: 'Create an issue in a repo. Needs approval and a token.', category: 'integrations', risk: 'high', action: 'github-create-issue', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'owner', required: true, type: 'string', description: 'Repo owner.' }, { name: 'repo', required: true, type: 'string', description: 'Repo name.' }, { name: 'title', required: true, type: 'string', description: 'Issue title (max 500 chars).' }, { name: 'body', required: false, type: 'string', description: 'Issue body.' }] },
    { id: 'github-comment-issue', name: 'GitHub: comment on issue', description: 'Post a comment on an issue. Needs approval and a token.', category: 'integrations', risk: 'high', action: 'github-comment-issue', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'owner', required: true, type: 'string', description: 'Repo owner.' }, { name: 'repo', required: true, type: 'string', description: 'Repo name.' }, { name: 'number', required: true, type: 'number', description: 'Issue number.' }, { name: 'body', required: true, type: 'string', description: 'Comment text.' }] },
    { id: 'github-pr-diff', name: 'GitHub: PR diff', description: 'Fetch a pull request as a unified diff (up to 200 KB).', category: 'integrations', risk: 'low', action: 'github-pr-diff', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'owner', required: true, type: 'string', description: 'Repo owner.' }, { name: 'repo', required: true, type: 'string', description: 'Repo name.' }, { name: 'number', required: true, type: 'number', description: 'Pull request number.' }] },
    { id: 'review-pr', name: 'Review a pull request', description: 'Fetch a PR diff and assemble it file-by-file with line numbers for review. Read-only; posting a review comment uses github-comment-issue, which always asks for approval. Never approves or merges a PR.', category: 'integrations', risk: 'medium', action: 'review-pr', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [{ name: 'owner', required: true, type: 'string', description: 'Repo owner.' }, { name: 'repo', required: true, type: 'string', description: 'Repo name.' }, { name: 'number', required: true, type: 'number', description: 'Pull request number.' }] },
    // ---- Safety (3) ----
    { id: 'checkpoint-list', name: 'List checkpoints', description: 'List file snapshots DevDeck took before edits/deletes.', category: 'safety', risk: 'low', action: 'checkpoint-list', execution: 'bridge', requiresApproval: false, enabledByDefault: true, args: [] },
    { id: 'checkpoint-restore', name: 'Restore checkpoint', description: 'Restore a file from a checkpoint snapshot.', category: 'safety', risk: 'high', action: 'checkpoint-restore', execution: 'bridge', requiresApproval: true, enabledByDefault: true, args: [{ name: 'id', required: true, type: 'string', description: 'Checkpoint ID, e.g. cp-….' }] },
    { id: 'cost-report', name: 'Cost report', description: 'Session tokens, spend, and spend cap for this session.', category: 'safety', risk: 'low', action: null, execution: 'local', requiresApproval: false, enabledByDefault: true, args: [] }
  ];

  var CATEGORIES = ['files', 'git', 'system', 'apps', 'web', 'memory', 'routines', 'integrations', 'safety'];

  function list() { return TOOLS.slice(); }
  function get(id) { return TOOLS.find(function (t) { return t.id === id; }) || null; }
  function byCategory(category) { return TOOLS.filter(function (t) { return t.category === category; }); }
  function byRisk(risk) { return TOOLS.filter(function (t) { return t.risk === risk; }); }
  // Actions that need a user approval before main.js runs them.
  // main.js derives its DESTRUCTIVE_ACTIONS set from this — the
  // registry is the single source of truth, so no hand-written
  // second list can drift out of sync (v1.8.0: git-add,
  // git-branch-create, git-checkout, copy-file, web-fetch and
  // friends were missing from main's list).
  function requiresApprovalActions() {
    var out = [];
    TOOLS.forEach(function (t) {
      if (t.requiresApproval && t.execution === 'bridge' && t.action && out.indexOf(t.action) < 0) out.push(t.action);
    });
    return out;
  }
  function search(query) {
    var q = String(query || '').toLowerCase().trim();
    if (!q) return list();
    // Rank matches on id / name / category above description-only
    // matches: searching "git" must list the git tools first, not a
    // tool that merely has "digits" in its description.
    var strong = [];
    var weak = [];
    TOOLS.forEach(function (t) {
      var inStrong = t.id.indexOf(q) >= 0 || t.name.toLowerCase().indexOf(q) >= 0 || t.category.indexOf(q) >= 0;
      if (inStrong) strong.push(t);
      else if (t.description.toLowerCase().indexOf(q) >= 0) weak.push(t);
    });
    return strong.concat(weak);
  }

  // Validate args for a tool call. Returns { ok, error?, args }.
  // Missing required args and wrong types are refused before anything runs.
  function validateArgs(tool, args) {
    var a = args || {};
    if (typeof a !== 'object' || Array.isArray(a)) return { ok: false, error: 'Tool arguments must be an object.' };
    var out = {};
    for (var i = 0; i < tool.args.length; i++) {
      var spec = tool.args[i];
      var v = a[spec.name];
      if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
        if (spec.required) return { ok: false, error: 'Tool "' + tool.id + '" needs "' + spec.name + '" (' + spec.description + ').' };
        continue;
      }
      if (spec.type === 'string' && typeof v !== 'string') return { ok: false, error: '"' + spec.name + '" must be text.' };
      if (spec.type === 'number' && (typeof v !== 'number' || !isFinite(v))) return { ok: false, error: '"' + spec.name + '" must be a number.' };
      if (spec.type === 'object' && typeof v !== 'object') return { ok: false, error: '"' + spec.name + '" must be an object.' };
      out[spec.name] = v;
    }
    if (tool.id === 'create-note' && out.path && !/\.m?d$|\.txt$/i.test(String(out.path))) {
      return { ok: false, error: 'A note path must end in .md or .txt.' };
    }
    return { ok: true, args: out };
  }

  // Map a validated tool call to the main-process action + params.
  // Returns null for local tools (handled in the renderer).
  function mapToAction(tool, args) {
    if (!tool || tool.execution === 'local' || !tool.action) return null;
    if (tool.id === 'list-windows') return { action: 'screen-list', params: { type: 'window' } };
    return { action: tool.action, params: args || {} };
  }

  // Web-fetch domain allowlist. Empty allowlist = fetch is off entirely.
  // Exact host match, or a subdomain of a listed host (api.example.com
  // matches example.com). No wildcards, no IP literals.
  function isAllowedDomain(url, domains) {
    try {
      var host = new URL(String(url)).hostname.toLowerCase().replace(/\.$/, '');
      if (!host || host.indexOf(':') >= 0 || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host === 'localhost') return false;
      var list = (domains || []).map(function (d) { return String(d || '').toLowerCase().trim().replace(/\.$/, ''); }).filter(Boolean);
      if (!list.length) return false;
      return list.some(function (d) { return host === d || host.endsWith('.' + d); });
    } catch (_) { return false; }
  }

  // Calculator: arithmetic only, no eval / Function. Recursive descent
  // parser for + - * / % ^ ( ) and decimals. Returns { ok, value } or
  // { ok: false, error }.
  function evaluateExpression(input) {
    var s = String(input == null ? '' : input).trim();
    if (!s) return { ok: false, error: 'No expression was given.' };
    if (!/^[0-9+\-*/%^().\s]+$/.test(s)) return { ok: false, error: 'Only numbers and + - * / % ^ ( ) are allowed.' };
    var i = 0;
    function peek() { return s[i]; }
    function eat() { return s[i++]; }
    function skip() { while (/\s/.test(s[i] || '')) i++; }
    function parseNumber() {
      skip();
      var start = i;
      while (/[0-9.]/.test(s[i] || '')) i++;
      if (start === i) throw new Error('Expected a number at position ' + (i + 1) + '.');
      var v = Number(s.slice(start, i));
      if (!isFinite(v)) throw new Error('That number is too large.');
      return v;
    }
    function parsePrimary() {
      skip();
      if (peek() === '(') { eat(); var v = parseAdd(); skip(); if (peek() !== ')') throw new Error('Missing closing ")".'); eat(); return v; }
      if (peek() === '-') { eat(); return -parsePrimary(); }
      if (peek() === '+') { eat(); return parsePrimary(); }
      return parseNumber();
    }
    function parsePow() {
      var v = parsePrimary();
      skip();
      if (peek() === '^') { eat(); var e = parsePow(); v = Math.pow(v, e); if (!isFinite(v)) throw new Error('Result is too large.'); }
      return v;
    }
    function parseMul() {
      var v = parsePow();
      for (;;) {
        skip();
        var op = peek();
        if (op === '*' || op === '/' || op === '%') {
          eat(); var r = parsePow();
          if (op === '*') v *= r;
          else if (op === '/') { if (r === 0) throw new Error('Division by zero.'); v /= r; }
          else { if (r === 0) throw new Error('Division by zero.'); v %= r; }
        } else return v;
      }
    }
    function parseAdd() {
      var v = parseMul();
      for (;;) {
        skip();
        var op = peek();
        if (op === '+' || op === '-') { eat(); var r = parseMul(); v = op === '+' ? v + r : v - r; }
        else return v;
      }
    }
    try {
      var value = parseAdd();
      skip();
      if (i < s.length) return { ok: false, error: 'Could not parse the expression at "' + s.slice(i, i + 8) + '".' };
      if (!isFinite(value)) return { ok: false, error: 'Result is too large.' };
      return { ok: true, value: value };
    } catch (err) { return { ok: false, error: err.message }; }
  }

  return {
    TOOLS: TOOLS, CATEGORIES: CATEGORIES,
    list: list, get: get, byCategory: byCategory, byRisk: byRisk, search: search,
    requiresApprovalActions: requiresApprovalActions,
    validateArgs: validateArgs, mapToAction: mapToAction,
    isAllowedDomain: isAllowedDomain, evaluateExpression: evaluateExpression
  };
});

// Regenerate docs/TOOLS.md from src/tools.js (the registry is the
// source of truth). Run: node scripts/gen-tools-doc.js
'use strict';
const fs = require('fs');
const path = require('path');
const tools = require('../src/tools');
const version = require('../package.json').version;

const rows = tools.list().map((t) =>
  '| ' + t.id + ' | ' + t.name + ' | ' + t.category + ' | ' + t.risk + ' | ' +
  (t.execution === 'local' ? 'local (renderer)' : 'bridge / IPC') + ' | ' + t.description + ' |'
).join('\n');

const notes = [
  '**Git tools are no longer read-only.** 1.2.0 adds `git-add`, `git-commit`, `git-branch-create`, `git-checkout`, and `git-merge`. Only those fixed subcommands run, via `execFile` (no shell). Branch names are validated (letters, digits, `. _ / -` only); commit messages are non-empty and max 500 chars. Commit and merge snapshot the repo working tree (checkpoints) and record HEAD first. A merge conflict is reported with the conflicted files listed — DevDeck **never auto-resolves a conflict**. There is still no clone, push, or pull tool.',
  '**GitHub is a real integration now.** `github-list-repos`, `github-list-issues`, `github-list-prs`, `github-create-issue`, `github-comment-issue`, `github-pr-diff` call the GitHub REST API (`src/github.js`). The token comes from the `GITHUB_TOKEN` environment variable only — DevDeck never stores it and never logs it (errors are redacted). Reads need Network allowed; writes need approval.',
  '**Web fetch is off by default.** The domain allowlist starts empty; add domains in Settings > Web fetch allowlist. Fetched pages are injection-scanned before Deck acts on them. `web-fetch-text` returns readable text with tags stripped.',
  '**Screen tools list only.** `screen-list` / `list-windows` return window and screen names — no screenshots, no capture. `focus-window` only focuses windows of allowed apps, by opening that app; DevDeck never injects mouse or keyboard input.',
  '**Local tools** (routine-list, routine-run, skill-list, mcp-list-tools, mcp-call-tool, cost-report) run in the DevDeck window, not through the bridge — they never leave the app.',
  '**Calculator** is arithmetic only (`+ - * / % ^ ( )`); it is a small parser, not `eval`.',
  '**YAML parsing is tiny on purpose.** `yaml-parse` handles flat `key: value` maps, nested maps, and lists. Anchors, aliases, and block scalars are refused with a plain error, not mis-parsed.',
  '**Archives.** `zip-create` makes a `.zip` when the `zip` binary exists, otherwise a `.tar.gz` via `tar` — the result names the format used. If neither binary exists, it fails with a plain error instead of pretending.',
  '**Patches.** `apply-patch` uses the `patch` binary when present, otherwise DevDeck\'s small built-in unified-diff applier (single-file, `@@` hunks). A diff it cannot apply fails without changing the file; a checkpoint is taken first either way.',
  '**Timers are in-memory.** `timer-set` / `list-timers` live only while DevDeck runs; a restart clears them.',
  '**Clipboard is Windows-only.** `clipboard-read` uses PowerShell `Get-Clipboard`; on Linux/macOS it returns an honest error.',
  '**Environment values are redacted by default.** `env-inspect` returns variable names only. `env-var-get` returns a value only for a small safe allowlist (`OS`, `NUMBER_OF_PROCESSORS`, `PROCESSOR_ARCHITECTURE`, `NODE_ENV`, `LANG`, `LC_ALL`, `TERM`); anything else comes back `[REDACTED]`.',
  '**No live file watcher.** `file-watch-info` reports the scheduled routines honestly and says DevDeck watches nothing in real time.',
  '**Developer tools (v1.5.0).** `review-pr` fetches a PR diff and assembles it file-by-file for review (read-only; posting uses `github-comment-issue`, approval-gated; nothing here approves or merges). `read-log` tails a log file and extracts file:line references; log content is injection-scanned. `search-code` is regex search with context lines and file-type filters. `preview-changes` assembles a multi-file change set into one preview and dry-runs each patch — it applies nothing; `apply-patch` does the applying, one approval per file. `lint-run` runs the project\'s own linter/formatter (ESLint, Prettier, Ruff, Black, flake8, gofmt) detected from its config; lint is a read-only report, format rewrites files after a checkpoint, and the tool asks for approval in both modes because the same tool can rewrite files. `api-request` sends an HTTP request to an allowlisted domain and saves it to `.devdeck/api-history.json` with auth headers redacted. The test-generation, error-fix, and commit-message workflows need no new tool — they are built-in skills (`Generate tests (run until green)`, `Draft a commit message`) that assemble the existing tools; see `docs/DEV-WORKFLOWS.md`.'
].map((n) => '- ' + n).join('\n');

const doc = '# DevDeck tools — v' + version + '\n' +
  '\n' +
  'DevDeck ' + version + ' ships **' + tools.list().length + ' tools**. This table is generated from `src/tools.js` — the registry is the source of truth, so this file cannot drift from the app. Regenerate it with `node scripts/gen-tools-doc.js`.\n' +
  '\n' +
  'Every tool goes through the single PC execution path in `main.js` (`executePcAction`), so the same checks apply as to a chat PC task: allowed folders, the hard blocklist (Windows / System32 / Program Files / ProgramData), per-category approvals (default-deny), sandbox mode, and the control Pause. No tool bypasses them. Turn a tool off in the Tools view and Deck refuses it.\n' +
  '\n' +
  'Use a tool from Chat: `tool: calculator {"expression": "2+2"}`, or say "list tools". High-risk tools show the approval dialog first.\n' +
  '\n' +
  '## The tools\n' +
  '\n' +
  '| ID | Name | Category | Risk | Runs | What it does |\n' +
  '|---|---|---|---|---|---|\n' +
  rows + '\n' +
  '\n' +
  '## Risk levels\n' +
  '\n' +
  '- **low** — reads only (list, search, git status/log/diff, system info). Runs without asking (Read is Allow by default).\n' +
  '- **medium** — changes something small or opens an app (append, rename, copy, open app, focus window, web-check). Asks unless you set the category to Allow.\n' +
  '- **high** — destructive or network (write, delete, move, run command, web-fetch, MCP call, checkpoint restore, git commit/merge, GitHub writes, process kill, run tests, apply patch). Always shows the approval dialog first, and takes a checkpoint where a file is involved.\n' +
  '\n' +
  '## Notes\n' +
  '\n' +
  notes + '\n';

fs.writeFileSync(path.join(__dirname, '..', 'docs', 'TOOLS.md'), doc);
console.log('wrote docs/TOOLS.md with ' + tools.list().length + ' tools');

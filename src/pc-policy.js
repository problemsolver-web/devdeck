// DevDeck PC policy — src/pc-policy.js (v1.0).
//
// The single source of truth for what DevDeck may touch on the PC.
// main.js delegates to these pure functions (no Electron dependency),
// so they can be unit-tested in plain Node. Keeping the policy in one
// place prevents the renderer, bridge, MCP, and routine paths from
// drifting apart — every client goes through the same checks.
//
// Rules, in order:
//  1. Blocked system paths always win, even if an allowed folder covers them.
//  2. The path must be inside an allowed folder (after resolving symlinks
//     for existing paths, so a symlink inside Desktop cannot point at
//     C:\Windows — the v1.0 symlink fix).
//  3. Destructive shell commands are refused outright, in every mode.
//  4. Per-category approvals: 'deny' wins over everything else.
//  5. Sensitive apps (banking / health / password managers) are never
//     opened or controlled by DevDeck.
const path = require('path');
const fs = require('fs');

const ALLOWED_APPS = {
  notepad: 'notepad.exe', calculator: 'calc.exe', calc: 'calc.exe',
  explorer: 'explorer.exe', paint: 'mspaint.exe', wordpad: 'write.exe',
  cmd: 'cmd.exe', powershell: 'powershell.exe'
};

// Apps DevDeck will never open or control, even if asked. Banking,
// health, and password-manager apps hold the user's most sensitive
// data; an agent has no business touching them. The list is matched
// by substring on the requested app name / executable name.
const SENSITIVE_APPS = [
  'bank', 'chase', 'paypal', 'venmo', 'revolut', 'monzo', 'barclays',
  'hsbc', 'lloyds', 'natwest', 'santander', 'health', 'epic', 'mychart',
  '1password', 'bitwarden', 'lastpass', 'keepass', 'dashlane',
  'whatsapp', 'telegram', 'signal', 'outlook', 'thunderbird'
];

const REFUSED_COMMANDS = [
  'format ', 'format.com', 'rmdir /s', 'rmdir/s', 'del /f', 'del /s',
  'del/f', 'del/s', 'rd /s', 'rd/s', 'erase /s', 'erase/s', 'shutdown',
  'stop-computer', 'restart-computer', 'remove-item -recurse',
  'diskpart', 'rm -rf', 'reg delete', 'reg add', 'net user',
  'powershell -enc', 'powershell -encodedcommand', 'invoke-expression',
  'iex ', 'certutil', 'bitsadmin', 'rundll32', 'mshta', 'wscript',
  'cscript', 'schtasks', 'sc create', 'sc config', 'takeown', 'icacls',
  'cipher /w', 'vssadmin delete', 'wbadmin delete', 'bcdedit'
];

const NETWORK_TOKENS = [
  'curl', 'wget', 'invoke-webrequest', 'iwr ', 'invoke-restmethod',
  'bitsadmin', 'certutil -urlcache', 'http://', 'https://'
];

function blockedPathsList(env) {
  const e = env || process.env;
  const blocked = [];
  const winDir = e.SystemRoot || e.windir || (process.platform === 'win32' ? 'C:\\Windows' : '');
  if (winDir) {
    blocked.push(winDir);
    blocked.push(path.join(winDir, 'System32'));
    blocked.push(path.join(winDir, 'SysWOW64'));
  }
  if (e.ProgramFiles) blocked.push(e.ProgramFiles);
  if (e['ProgramFiles(x86)']) blocked.push(e['ProgramFiles(x86)']);
  if (e.ProgramData) blocked.push(e.ProgramData);
  return blocked.filter(Boolean);
}

function isInside(dir, parent) {
  const rel = path.relative(parent, dir);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

// Resolve symlinks for existing paths (and for the nearest existing
// parent of a not-yet-created path), so a symlink cannot smuggle a
// blocked location inside an allowed folder.
function resolveReal(p) {
  const resolved = path.resolve(p);
  try {
    return fs.realpathSync(resolved);
  } catch (_) {
    // Not yet created: resolve the nearest existing parent, then re-attach.
    let dir = path.dirname(resolved);
    const tail = [path.basename(resolved)];
    while (dir && dir !== path.dirname(dir)) {
      try { return path.join(fs.realpathSync(dir), ...tail); } catch (_) {
        tail.unshift(path.basename(dir));
        dir = path.dirname(dir);
      }
    }
    return resolved;
  }
}

// Windows-style check, independent of the host OS: a path written
// with backslashes (C:\\Windows\System32\…) must be recognised as
// blocked even on a Linux build/test machine, where path.resolve
// would treat the backslashes as filename characters. Without this,
// the blocklist is only testable on Windows — a responsible audit
// must be able to verify it anywhere.
function isBlockedWindowsStyle(p, env) {
  if (typeof p !== 'string') return false;
  const norm = p.replace(/\\/g, '/').toLowerCase();
  return blockedPathsList(env).some((b) => {
    const bl = b.replace(/\\/g, '/').toLowerCase();
    return norm === bl || norm.startsWith(bl + '/');
  });
}

function isBlocked(resolved, env) {
  if (!resolved) return true;
  const lower = resolved.toLowerCase();
  if (isBlockedWindowsStyle(resolved, env)) return true;
  return blockedPathsList(env).some((b) => {
    const bl = b.toLowerCase();
    return lower === bl || lower.startsWith(bl + path.sep);
  });
}

// options: { allowedFolders: string[], env }
// Returns { ok, error? }. The resolved (symlink-free) path is returned
// as `resolved` so callers act on the real location, not the link.
function checkAllowed(p, options) {
  const opts = options || {};
  if (typeof p !== 'string' || !p.trim()) return { ok: false, error: 'No path was given.' };
  if (isBlockedWindowsStyle(p.trim(), opts.env)) {
    return { ok: false, error: 'Blocked path: DevDeck never touches Windows, System32, SysWOW64, Program Files, or ProgramData.', resolved: p.trim() };
  }
  const resolved = resolveReal(p.trim());
  if (isBlocked(resolved, opts.env)) {
    return { ok: false, error: 'Blocked path: DevDeck never touches Windows, System32, SysWOW64, Program Files, or ProgramData.', resolved };
  }
  const allowed = Array.isArray(opts.allowedFolders) ? opts.allowedFolders : [];
  const inside = allowed.some((folder) => isInside(resolved, resolveReal(folder)));
  if (!inside) {
    return { ok: false, error: 'Outside your allowed folders. Allowed: ' + allowed.join(', ') + '. Add a folder in Settings > PC Access to use it.', resolved };
  }
  return { ok: true, resolved };
}

function categoryForAction(name) {
  if (name === 'read-file' || name === 'list-files' || name === 'list-dir' || name === 'system-info' ||
      name === 'folder-tree' || name === 'search-files' || name === 'search-content' || name === 'file-info' ||
      name === 'git-status' || name === 'git-log' || name === 'git-diff' || name === 'git-branch' ||
      name === 'date-time' || name === 'calculator' || name === 'process-list' || name === 'disk-usage' ||
      name === 'screen-list' || name === 'memory-search' || name === 'notes-search' || name === 'checkpoint-list' ||
      name === 'json-parse' || name === 'json-query' || name === 'yaml-parse' || name === 'csv-analyze' ||
      name === 'image-info' || name === 'hash-file' || name === 'base64-encode' || name === 'base64-decode' ||
      name === 'url-encode' || name === 'url-decode' || name === 'uuid-generate' || name === 'random-password' ||
      name === 'env-inspect' || name === 'env-var-get' || name === 'uptime' || name === 'memory-usage' ||
      name === 'cpu-usage' || name === 'file-watch-info' || name === 'clipboard-read' || name === 'diff-files' ||
      name === 'timer-set' || name === 'list-timers' || name === 'read-log' || name === 'search-code' ||
      name === 'preview-changes') return 'read';
  if (name === 'write-file' || name === 'create-folder' || name === 'delete-path' || name === 'delete-file' ||
      name === 'append-file' || name === 'rename-file' || name === 'copy-file' || name === 'move-file' ||
      name === 'create-note' || name === 'memory-add' || name === 'checkpoint-restore' ||
      name === 'git-add' || name === 'git-commit' || name === 'git-branch-create' || name === 'git-checkout' ||
      name === 'git-merge' || name === 'apply-patch' || name === 'zip-create') return 'edit';
  if (name === 'run-command' || name === 'process-kill' || name === 'run-tests' || name === 'lint-run') return 'run';
  if (name === 'web-fetch' || name === 'web-check' || name === 'web-fetch-text' || name === 'api-request' ||
      name === 'github-list-repos' || name === 'github-list-issues' || name === 'github-list-prs' ||
      name === 'github-create-issue' || name === 'github-comment-issue' || name === 'github-pr-diff' ||
      name === 'review-pr') return 'network';
  if (name === 'open-app' || name === 'open-path' || name === 'focus-window') return 'appControl';
  return 'edit';
}

function isNetworkCommand(cmd) {
  const lower = String(cmd || '').toLowerCase();
  return NETWORK_TOKENS.some((t) => lower.includes(t));
}

// --- v1.8.0: command normalisation before the denylist match --------
// The old refusedCommandReason matched the raw string, so trivial
// obfuscation dodged it: double spaces (`reg  delete`), caret
// escaping (`reg^ delete` — cmd.exe's escape character), and short
// flags (`powershell -e`, `pwsh -enc`). Normalise first, then match:
//   - strip `^` (cmd escape) everywhere,
//   - collapse every run of whitespace to one space,
//   - expand the `pwsh` alias to `powershell` (same binary family),
//   - expand any unambiguous prefix of `-EncodedCommand`
//     (`-e`, `-en`, `-enc`, …) to the full flag, with or without `.exe`.
// The normalised form is what the denylist sees; the original
// command is what (may) run, so a refusal message names the matched
// denylist entry, never the normalised text.
function normalizeCommand(cmd) {
  let s = String(cmd || '').toLowerCase().replace(/\^/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/\bpwsh(\.exe)?\b/g, 'powershell');
  s = s.replace(/\b(reg|net|sc|del|erase|rmdir|rd|format|shutdown|diskpart|certutil|bitsadmin|rundll32|mshta|wscript|cscript|schtasks|takeown|icacls|cipher|vssadmin|wbadmin|bcdedit)\.exe\b/g, '$1');
  // -e / -en / -enc / -enco… → -encodedcommand (PowerShell accepts
  // any unambiguous prefix of a parameter name).
  s = s.replace(/\bpowershell(\.exe)?\s+-e(nc(oded(command)?)?)?\b/g, 'powershell -encodedcommand');
  return s;
}

function refusedCommandReason(cmd) {
  const lower = normalizeCommand(cmd);
  if (!lower) return 'No command was given.';
  const hit = REFUSED_COMMANDS.find((bad) => lower.includes(bad));
  if (hit) return 'That command is blocked by DevDeck for safety (matched: "' + hit.trim() + '").';
  // `iex` (Invoke-Expression) as a standalone token: the denylist
  // entry 'iex ' misses `iex` at the end of a command or before `(`.
  if (/\biex\b/.test(lower)) return 'That command is blocked by DevDeck for safety (matched: "iex").';
  return null;
}

// --- v1.8.0: executable extensions ------------------------------------
// Opening one of these with the OS default handler RUNS it on
// Windows (.exe/.msi/.bat/.ps1/.lnk/…), so open-path must refuse
// them outright — approval or not. Directories (no extension) and
// ordinary documents pass.
const EXECUTABLE_EXTENSIONS = new Set(['.exe', '.msi', '.bat', '.cmd', '.ps1', '.psm1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.hta', '.lnk', '.scr', '.com', '.jar', '.msc', '.cpl', '.reg', '.url', '.scf', '.msp', '.gadget', '.application', '.chm', '.inf', '.ins', '.isp']);
function isExecutablePath(p) {
  // Windows strips trailing dots/spaces, so "evil.exe." still runs.
  const cleaned = String(p || '').replace(/[. ]+$/, '');
  const ext = path.extname(cleaned).toLowerCase();
  return EXECUTABLE_EXTENSIONS.has(ext);
}

function isSensitiveApp(name) {
  const lower = String(name || '').toLowerCase();
  return SENSITIVE_APPS.some((s) => lower.includes(s));
}

// --- v1.2.0: git-write validation -------------------------------------
// Branch names: letters, digits, . _ / - only; no leading '-' or '/',
// no '..', no trailing '/', no spaces — so a branch name can never
// smuggle a flag or a path into the fixed git subcommand.
function isValidBranchName(name) {
  const b = String(name || '');
  if (!b || b.length > 100) return false;
  if (!/^[A-Za-z0-9._\/-]+$/.test(b)) return false;
  if (b.startsWith('-') || b.startsWith('/') || b.endsWith('/') || b.includes('..')) return false;
  if (b.includes('//')) return false;
  return true;
}

// Commit messages: non-empty, max 500 chars, single logical line
// content is allowed (multi-line ok) but no NUL/control chars.
function validateCommitMessage(msg) {
  const m = String(msg == null ? '' : msg);
  if (!m.trim()) return { ok: false, error: 'Commit message must not be empty.' };
  if (m.length > 500) return { ok: false, error: 'Commit message is too long (max 500 chars).' };
  if (/[\0-\x08\x0b\x0c\x0e-\x1f]/.test(m)) return { ok: false, error: 'Commit message contains control characters.' };
  return { ok: true, message: m };
}

// A git repo path must be inside an allowed folder and contain .git.
function isGitRepoDir(resolved) {
  try { return fs.existsSync(path.join(resolved, '.git')); } catch { return false; }
}

// --- v1.2.0: process-kill allowlist -----------------------------------
// Only processes that are safe to stop: user apps DevDeck itself can
// open, plus 'sleep' on Unix (the harmless test target). System
// processes, browsers, and anything else are refused.
const ALLOWED_KILL_PROCESSES = process.platform === 'win32'
  ? ['notepad.exe', 'calc.exe', 'mspaint.exe', 'write.exe']
  : ['sleep'];

function isAllowedKillProcess(name) {
  return ALLOWED_KILL_PROCESSES.includes(String(name || '').trim().toLowerCase());
}

// --- v1.2.0: env-var allowlist ----------------------------------------
// Only these variables may have their VALUE returned by env-var-get.
// Anything else returns [REDACTED]: env values routinely contain
// usernames, paths, and tokens.
const SAFE_ENV_VARS = ['OS', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'NODE_ENV', 'LANG', 'LC_ALL', 'TERM'];

function isSafeEnvVar(name) {
  return SAFE_ENV_VARS.includes(String(name || '').trim().toUpperCase());
}

function resolveApp(name) {
  const key = String(name || '').trim().toLowerCase();
  if (isSensitiveApp(key)) return { ok: false, error: 'DevDeck never opens banking, health, messaging, or password-manager apps.' };
  const exe = Object.prototype.hasOwnProperty.call(ALLOWED_APPS, key) ? ALLOWED_APPS[key] : null;
  if (!exe) return { ok: false, error: 'DevDeck can only open: ' + Object.keys(ALLOWED_APPS).join(', ') + '.' };
  return { ok: true, app: key, exe };
}

module.exports = {
  ALLOWED_APPS, SENSITIVE_APPS, REFUSED_COMMANDS, NETWORK_TOKENS,
  ALLOWED_KILL_PROCESSES, SAFE_ENV_VARS,
  EXECUTABLE_EXTENSIONS,
  blockedPathsList, isInside, resolveReal, isBlocked, isBlockedWindowsStyle, checkAllowed,
  categoryForAction, isNetworkCommand, normalizeCommand, refusedCommandReason, isExecutablePath,
  isSensitiveApp, resolveApp,
  isValidBranchName, validateCommitMessage, isGitRepoDir,
  isAllowedKillProcess, isSafeEnvVar
};

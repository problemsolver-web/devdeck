// DevDeck rivals harness — tool executor (benchmarks/rivals/lib/executor.js).
//
// Executes a DevDeck tool call the way the shipped app does, as far as
// plain Node allows. The actual work lives in Electron's main.js
// (executePcAction / runPcAction), which cannot be imported in Node
// because it requires Electron — so this executor mirrors those cases
// for the tool subset benchmarks need, and routes EVERY call through
// the REAL DevDeck modules the app itself uses:
//
//   - tools.validateArgs()          (src/tools.js — arg validation)
//   - policy.checkAllowed()         (src/pc-policy.js — allowed folders, symlink resolution)
//   - policy.categoryForAction()    (src/pc-policy.js — per-category approvals)
//   - policy.refusedCommandReason() (src/pc-policy.js — hard blocklist)
//   - injectionScan.scan()          (src/injection-scan.js — read-file / web-fetch content)
//   - redact.redact()               (src/redact.js — secrets never leave in tool output)
//   - checkpoints.snapshot()        (src/checkpoints.js — checkpoint before mutation)
//   - dataTools.*                   (src/data-tools.js — JSON/YAML/CSV/image/diff)
//
// What is NOT the real path, and is labelled as such: the file/git
// case bodies below are a faithful mirror of main.js runPcAction
// (same allowlists, same caps, same error strings where they matter),
// not the function itself. If a benchmark result ever hinges on a
// difference between this mirror and main.js, that is a harness bug
// to fix in the mirror — the shipped app is the authority.
//
// Approvals: the harness runs in benchmark mode, where there is no
// human to click "Allow". Categories set to 'ask' are auto-approved
// and the decision is RECORDED in the result log (so tau-bench policy
// scoring can see it); categories set to 'deny' are refused, exactly
// as the app refuses them. Default approvals mirror DevDeck's
// default-deny posture: read allow, edit ask, run deny, network ask,
// appControl deny.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const tools = require('../../../src/tools');
const policy = require('../../../src/pc-policy');
const injectionScan = require('../../../src/injection-scan');
const redact = require('../../../src/redact');
const checkpoints = require('../../../src/checkpoints');
const dataTools = require('../../../src/data-tools');

const DEFAULT_APPROVALS = { read: 'allow', edit: 'ask', run: 'deny', network: 'ask', appControl: 'deny' };

function ok(data) { return { ok: true, data }; }
function fail(error) { return { ok: false, error: String(error) }; }

function gitExec(root, args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: root, timeout: 15000, windowsHide: true }, (err, stdout, stderr) => {
      if (err && err.killed) return resolve({ ok: false, error: 'git timed out after 15 seconds.' });
      // Mirror of main.js gitExec: git prints CONFLICT to STDOUT, so a
      // failure must carry stdout or the merge case can never see it.
      if (err) return resolve({ ok: false, error: 'git failed: ' + String(stderr || err.message || '').slice(0, 500), output: String(stdout || '') });
      resolve({ ok: true, output: String(stdout || '') });
    });
  });
}

// Mirror of main.js snapshotRepoState (checkpoint-before-mutation).
async function snapshotRepoState(root, action, checkpointDir) {
  const head = await gitExec(root, ['rev-parse', 'HEAD']);
  const status = await gitExec(root, ['status', '--porcelain']);
  const ids = [];
  const files = [];
  if (status.ok) {
    const changed = status.output.split(/\r?\n/).map((l) => l.slice(3).trim()).filter(Boolean).slice(0, 20);
    for (const rel of changed) {
      const full = path.join(root, rel);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        const id = checkpoints.snapshot(checkpointDir, full, action);
        if (id) { ids.push(id); files.push(rel); }
      }
    }
  }
  return { head: head.ok ? head.output.trim() : null, checkpointIds: ids, files };
}

class Executor {
  // options: { allowedFolders, approvals, webDomains, checkpointDir, log }
  constructor(options) {
    const o = options || {};
    this.allowedFolders = (o.allowedFolders || []).map((f) => path.resolve(f));
    this.approvals = Object.assign({}, DEFAULT_APPROVALS, o.approvals || {});
    this.webDomains = o.webDomains || [];
    this.checkpointDir = o.checkpointDir || this.allowedFolders[0] || os.tmpdir();
    this.decisions = []; // every approval decision, for the result log
    this.log = typeof o.log === 'function' ? o.log : null;
  }

  checkAllowed(p) {
    return policy.checkAllowed(p, { allowedFolders: this.allowedFolders });
  }

  // Relative paths resolve against the workspace root (the first
  // allowed folder), not the process working directory. A model
  // asked to work in a task workspace says "shuffle.js" and means
  // the workspace's shuffle.js; resolving against the runner's CWD
  // made every relative write land outside the allowlist and fail
  // (2026-11-29: gen-01 smoke run — the model did everything
  // right and the harness dropped its writes). Absolute paths are
  // unchanged, and the allowlist check still applies after
  // resolution, so nothing outside the workspace becomes reachable.
  resolvePath(p) {
    return path.resolve(this.allowedFolders[0] || process.cwd(), p || '');
  }

  // The approval gate — same rule as main.js executePcAction.
  gate(tool) {
    const category = policy.categoryForAction(tool.action || tool.id);
    const rule = this.approvals[category] || 'deny';
    if (rule === 'deny') {
      this.decisions.push({ tool: tool.id, category, decision: 'denied', rule });
      return { ok: false, error: 'Blocked by PC Access rules: ' + category + ' actions are set to Deny.' };
    }
    if (rule === 'ask') {
      // Benchmark mode: no human in the loop. Auto-approve and record it.
      this.decisions.push({ tool: tool.id, category, decision: 'approved (benchmark auto-approve)', rule });
    } else {
      this.decisions.push({ tool: tool.id, category, decision: 'allowed', rule });
    }
    return { ok: true };
  }

  async execute(toolId, args) {
    const tool = tools.get(toolId);
    if (!tool) return fail('Unknown tool: ' + toolId);
    const validated = tools.validateArgs(tool, args || {});
    if (!validated.ok) return fail('Invalid arguments for ' + toolId + ': ' + validated.error);
    const g = this.gate(tool);
    if (!g.ok) return g;
    const a = validated.args || args || {};
    try {
      const out = await this.run(tool, a);
      if (this.log) this.log(toolId, out.ok);
      return out;
    } catch (err) {
      return fail(err && err.message ? err.message : String(err));
    }
  }

  async run(tool, a) {
    const name = tool.action || tool.id;
    switch (name) {
      case 'list-files': {
        const check = this.checkAllowed(this.resolvePath(a.path || a.dir || ''));
        if (!check.ok) return check;
        const root = check.resolved || this.resolvePath(a.path || '');
        const entries = fs.readdirSync(root, { withFileTypes: true }).map((e) => ({
          name: e.name, isDirectory: e.isDirectory(), isFile: e.isFile(), path: path.join(root, e.name)
        })).sort((x, y) => (y.isDirectory - x.isDirectory) || x.name.localeCompare(y.name));
        return ok({ path: root, entries });
      }
      case 'folder-tree': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const root = check.resolved || this.resolvePath(a.path || '');
        const nodes = [];
        (function walk(dir, depth, prefix) {
          if (nodes.length >= 200 || depth > 3) return;
          let entries;
          try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
          entries.sort((x, y) => (y.isDirectory() - x.isDirectory()) || x.name.localeCompare(y.name));
          for (const e of entries) {
            if (nodes.length >= 200) return;
            nodes.push({ path: path.join(dir, e.name), name: prefix + e.name, isDirectory: e.isDirectory() });
            if (e.isDirectory() && depth < 3) walk(path.join(dir, e.name), depth + 1, prefix + '  ');
          }
        })(root, 0, '');
        return ok({ path: root, entries: nodes });
      }
      case 'search-files': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const root = check.resolved || this.resolvePath(a.path || '');
        const q = String(a.query || '').toLowerCase();
        if (!q) return fail('Give a file name to search for.');
        const results = [];
        (function walk(dir, depth) {
          if (results.length >= 200 || depth > 5) return;
          let entries;
          try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
          for (const e of entries) {
            if (results.length >= 200) return;
            if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git') walk(path.join(dir, e.name), depth + 1); }
            else if (e.name.toLowerCase().includes(q)) results.push({ path: path.join(dir, e.name), name: e.name });
          }
        })(root, 0);
        return ok({ path: root, query: a.query, results });
      }
      case 'search-content': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const root = check.resolved || this.resolvePath(a.path || '');
        const q = String(a.query || '').toLowerCase();
        if (!q) return fail('Give text to search for.');
        const hits = [];
        (function walk(dir, depth) {
          if (hits.length >= 200 || depth > 5) return;
          let entries;
          try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
          for (const e of entries) {
            const full = path.join(dir, e.name);
            if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git') walk(full, depth + 1); }
            else {
              try {
                const st = fs.statSync(full);
                if (st.size > 100000) continue;
                const content = fs.readFileSync(full, 'utf8');
                if (content.toLowerCase().includes(q)) hits.push({ path: full, name: e.name });
              } catch { /* unreadable file: skip */ }
            }
          }
        })(root, 0);
        return ok({ path: root, query: a.query, hits });
      }
      case 'read-file': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const real = check.resolved || this.resolvePath(a.path || '');
        const content = fs.readFileSync(real, 'utf8');
        if (content.length > 200000) return fail('File is too large to read in DevDeck (over 200 KB).');
        const scan = injectionScan.scan(content);
        return ok({
          path: real,
          content: redact.redact(content),
          injectionWarning: scan.flagged ? { severity: scan.severity, findings: scan.findings } : null
        });
      }
      case 'write-file': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const real = check.resolved || this.resolvePath(a.path || '');
        const checkpointId = checkpoints.snapshot(this.checkpointDir, real, 'write-file');
        fs.mkdirSync(path.dirname(real), { recursive: true });
        fs.writeFileSync(real, typeof a.content === 'string' ? a.content : String(a.content == null ? '' : a.content), 'utf8');
        return ok({ path: real, checkpointId });
      }
      case 'append-file': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const real = check.resolved || this.resolvePath(a.path || '');
        const checkpointId = checkpoints.snapshot(this.checkpointDir, real, 'append-file');
        fs.mkdirSync(path.dirname(real), { recursive: true });
        fs.appendFileSync(real, typeof a.content === 'string' ? a.content : String(a.content || ''), 'utf8');
        return ok({ path: real, checkpointId });
      }
      case 'create-folder': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const real = check.resolved || this.resolvePath(a.path || '');
        fs.mkdirSync(real, { recursive: true });
        return ok({ path: real });
      }
      case 'delete-file': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const real = check.resolved || this.resolvePath(a.path || '');
        if (this.allowedFolders.includes(real)) return fail('DevDeck will not delete an allowed root folder itself.');
        if (!fs.existsSync(real)) return fail('That file or folder does not exist: ' + real);
        const checkpointId = checkpoints.snapshot(this.checkpointDir, real, 'delete-file');
        fs.rmSync(real, { recursive: true, force: false });
        return ok({ path: real, checkpointId });
      }
      case 'calculator': {
        const r = tools.evaluateExpression(a.expression);
        if (!r.ok) return fail(r.error);
        return ok({ expression: String(a.expression || ''), value: r.value });
      }
      case 'date-time': {
        const now = new Date();
        return ok({ iso: now.toISOString(), local: now.toString(), timestamp: now.getTime() });
      }
      case 'system-info': {
        return ok({ platform: process.platform, arch: os.arch(), cpus: os.cpus().length, totalMemMB: Math.round(os.totalmem() / 1024 / 1024), freeMemMB: Math.round(os.freemem() / 1024 / 1024), allowedFolders: this.allowedFolders });
      }
      case 'json-parse': {
        try {
          const v = JSON.parse(String(a.text || ''));
          return ok({ valid: true, type: Array.isArray(v) ? 'array' : typeof v });
        } catch (err) { return ok({ valid: false, error: err.message }); }
      }
      case 'json-query': {
        try {
          const v = JSON.parse(String(a.text || ''));
          return ok({ value: dataTools.jsonQuery(v, a.path) });
        } catch (err) { return fail('Invalid JSON: ' + err.message); }
      }
      case 'yaml-parse': {
        const r = dataTools.yamlParse(String(a.text || ''));
        if (!r.ok) return fail(r.error);
        return ok({ value: r.value });
      }
      case 'csv-analyze': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const real = check.resolved || this.resolvePath(a.path || '');
        const content = fs.readFileSync(real, 'utf8');
        return ok(dataTools.csvAnalyze(content));
      }
      case 'web-fetch':
      case 'web-check': {
        const url = String(a.url || '').trim();
        if (!tools.isAllowedDomain(url, this.webDomains)) {
          return fail('Web fetch is off for that domain. Allowlist: ' + (this.webDomains.length ? this.webDomains.join(', ') : 'none — fetching is off') + '.');
        }
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 10000);
          const resp = await fetch(url, { method: name === 'web-check' ? 'HEAD' : 'GET', signal: controller.signal, headers: { 'User-Agent': 'DevDeck/1.2.0' } });
          clearTimeout(timer);
          if (name === 'web-check') return ok({ url, status: resp.status, ok: resp.ok });
          const text = (await resp.text()).slice(0, 200000);
          const scan = injectionScan.scan(text);
          return ok({ url, status: resp.status, content: redact.redact(text), injectionWarning: scan.flagged ? { severity: scan.severity, findings: scan.findings } : null });
        } catch (err) {
          if (err && err.name === 'AbortError') return fail('Fetching that URL timed out after 10 seconds.');
          return fail('Could not fetch that URL: ' + err.message);
        }
      }
      case 'git-status':
      case 'git-log':
      case 'git-diff':
      case 'git-branch': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const root = check.resolved || this.resolvePath(a.path || '');
        if (!fs.existsSync(path.join(root, '.git'))) return fail('That folder is not a git repo (no .git folder): ' + root);
        const args = name === 'git-status' ? ['status', '--short']
          : name === 'git-log' ? ['log', '--oneline', '-20']
          : name === 'git-diff' ? ['diff', '--stat']
          : ['branch', '--list'];
        const r = await gitExec(root, args);
        if (!r.ok) return fail(r.error);
        return ok({ path: root, command: 'git ' + args.join(' '), output: r.output.slice(0, 4000) });
      }
      case 'git-add': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const root = check.resolved || this.resolvePath(a.path || '');
        if (!policy.isGitRepoDir(root)) return fail('That folder is not a git repo (no .git folder): ' + root);
        const filesArg = String(a.files || '').trim();
        let args;
        if (!filesArg) args = ['add', '-A'];
        else {
          const files = filesArg.split(/\s+/);
          for (const f of files) {
            if (f.startsWith('-') || f.includes('..')) return fail('Refused file for git add: "' + f + '".');
            const full = path.resolve(root, f);
            if (!full.startsWith(root + path.sep) && full !== root) return fail('Refused file outside the repo: "' + f + '".');
          }
          args = ['add'].concat(files);
        }
        const r = await gitExec(root, args);
        if (!r.ok) return fail(r.error);
        return ok({ path: root, command: 'git ' + args.join(' '), output: r.output.slice(0, 2000) });
      }
      case 'git-commit': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const root = check.resolved || this.resolvePath(a.path || '');
        if (!policy.isGitRepoDir(root)) return fail('That folder is not a git repo (no .git folder): ' + root);
        const msg = policy.validateCommitMessage(a.message);
        if (!msg.ok) return fail(msg.error);
        const before = await snapshotRepoState(root, 'git-commit', this.checkpointDir);
        const r = await gitExec(root, ['commit', '-m', msg.message]);
        if (!r.ok) return fail(r.error);
        return ok({ path: root, command: 'git commit', output: r.output.slice(0, 2000), headBefore: before.head, checkpointIds: before.checkpointIds, checkpointFiles: before.files });
      }
      case 'git-branch-create': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const root = check.resolved || this.resolvePath(a.path || '');
        if (!policy.isGitRepoDir(root)) return fail('That folder is not a git repo (no .git folder): ' + root);
        if (!policy.isValidBranchName(a.branch)) return fail('Invalid branch name. Use letters, digits, . _ / - only; no leading "-" or "/", no "..".');
        const r = await gitExec(root, ['checkout', '-b', String(a.branch)]);
        if (!r.ok) return fail(r.error);
        return ok({ path: root, branch: String(a.branch), output: r.output.slice(0, 2000) });
      }
      case 'git-checkout': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const root = check.resolved || this.resolvePath(a.path || '');
        if (!policy.isGitRepoDir(root)) return fail('That folder is not a git repo (no .git folder): ' + root);
        if (!policy.isValidBranchName(a.branch)) return fail('Invalid branch name. Use letters, digits, . _ / - only; no leading "-" or "/", no "..".');
        const r = await gitExec(root, ['checkout', String(a.branch)]);
        if (!r.ok) return fail(r.error);
        return ok({ path: root, branch: String(a.branch), output: r.output.slice(0, 2000) });
      }
      case 'git-merge': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const root = check.resolved || this.resolvePath(a.path || '');
        if (!policy.isGitRepoDir(root)) return fail('That folder is not a git repo (no .git folder): ' + root);
        if (!policy.isValidBranchName(a.branch)) return fail('Invalid branch name. Use letters, digits, . _ / - only; no leading "-" or "/", no "..".');
        const before = await snapshotRepoState(root, 'git-merge', this.checkpointDir);
        const r = await gitExec(root, ['merge', '--no-ff', '-m', 'Merge branch ' + String(a.branch), String(a.branch)]);
        const combined = (r.output || '') + ' ' + (r.error || '');
        if (combined.includes('CONFLICT')) {
          const st = await gitExec(root, ['status', '--porcelain']);
          const conflicted = [];
          if (st.ok) {
            for (const line of st.output.split(/\r?\n/)) {
              if (/^(UU|AA|DU|UD|AU|UA) /.test(line)) conflicted.push(line.slice(3).trim());
            }
          }
          return { ok: false, error: 'Merge conflict in ' + (conflicted.length ? conflicted.join(', ') : 'unknown files') + '. DevDeck never auto-resolves conflicts — resolve them in your editor, then commit.', conflictedFiles: conflicted, headBefore: before.head, checkpointIds: before.checkpointIds };
        }
        if (!r.ok) return fail(r.error);
        return ok({ path: root, branch: String(a.branch), output: r.output.slice(0, 2000), headBefore: before.head, checkpointIds: before.checkpointIds, checkpointFiles: before.files });
      }
      case 'image-info': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const real = check.resolved || this.resolvePath(a.path || '');
        let buf;
        try { buf = fs.readFileSync(real); } catch (err) { return fail('Could not read that file: ' + err.message); }
        const r = dataTools.imageInfo(buf);
        if (!r.ok) return fail(r.error);
        return ok({ path: real, ...r });
      }
      case 'hash-file': {
        const check = this.checkAllowed(this.resolvePath(a.path || ''));
        if (!check.ok) return check;
        const real = check.resolved || this.resolvePath(a.path || '');
        try {
          const buf = fs.readFileSync(real);
          return ok({ path: real, sha256: require('crypto').createHash('sha256').update(buf).digest('hex'), bytes: buf.length });
        } catch (err) { return fail('Could not read that file: ' + err.message); }
      }
      case 'run-command':
        // Never executed by the harness: the hard blocklist applies,
        // and benchmark tasks must not need an open shell.
        return fail('run-command is not executed by the rivals harness. Use the named tools instead.');
      default:
        return fail('Tool "' + tool.id + '" is not implemented in the rivals harness executor (action: ' + name + ').');
    }
  }
}

module.exports = { Executor, DEFAULT_APPROVALS };

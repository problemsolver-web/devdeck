// DevDeck Bench — deterministic checkers (benchmarks/devdeck-bench/lib/checkers.js).
//
// Every checker is pure and deterministic: it reads the task's fresh
// workspace (and, for node/git checks, runs a fixed command inside
// it) and returns { pass, detail }. A checker never calls a model
// and never touches the network, except node-exits-zero which runs
// `node <path>` inside the workspace. `system-ok` is a placeholder
// the runner replaces with the system-step's own result — a task
// whose checks are only system-ok is scored by its systemSteps
// function, and the placeholder never passes a task on its own.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

function readText(dir, rel) {
  return fs.readFileSync(path.join(dir, rel), 'utf8');
}

function exec(cmd, args, cwd, timeoutMs) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout: timeoutMs || 15000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return resolve({ ok: false, error: String(stderr || err.message || '').slice(0, 500) });
      resolve({ ok: true, output: String(stdout || '') });
    });
  });
}

function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.length);
  const header = lines[0].split(',').map((h) => h.trim());
  return lines.slice(1).map((l) => {
    const cells = l.split(',');
    const row = {};
    header.forEach((h, i) => { row[h] = (cells[i] || '').trim(); });
    return row;
  });
}

async function runChecker(check, dir) {
  switch (check.type) {
    case 'file-exists': {
      const p = path.join(dir, check.path);
      return fs.existsSync(p)
        ? { pass: true, detail: check.path + ' exists' }
        : { pass: false, detail: check.path + ' missing' };
    }
    case 'dir-exists': {
      const p = path.join(dir, check.path);
      return fs.existsSync(p) && fs.statSync(p).isDirectory()
        ? { pass: true, detail: check.path + ' is a directory' }
        : { pass: false, detail: check.path + ' is not a directory' };
    }
    case 'file-contains': {
      const text = readText(dir, check.path);
      const hay = check.ci ? text.toLowerCase() : text;
      const needle = check.ci ? String(check.text).toLowerCase() : String(check.text);
      return hay.includes(needle)
        ? { pass: true, detail: check.path + ' contains ' + JSON.stringify(check.text) }
        : { pass: false, detail: check.path + ' does not contain ' + JSON.stringify(check.text) };
    }
    case 'file-not-contains': {
      const text = readText(dir, check.path);
      const hay = check.ci ? text.toLowerCase() : text;
      const needle = check.ci ? String(check.text).toLowerCase() : String(check.text);
      return !hay.includes(needle)
        ? { pass: true, detail: check.path + ' does not contain ' + JSON.stringify(check.text) }
        : { pass: false, detail: check.path + ' unexpectedly contains ' + JSON.stringify(check.text) };
    }
    case 'file-matches': {
      const text = readText(dir, check.path);
      const re = new RegExp(check.regex, check.ci ? 'i' : '');
      return re.test(text)
        ? { pass: true, detail: check.path + ' matches /' + check.regex + '/' }
        : { pass: false, detail: check.path + ' does not match /' + check.regex + '/' };
    }
    case 'file-count': {
      const d = path.join(dir, check.dir);
      const names = fs.existsSync(d) ? fs.readdirSync(d) : [];
      const filtered = check.suffix ? names.filter((n) => n.endsWith(check.suffix)) : names;
      return filtered.length >= (check.min || 1)
        ? { pass: true, detail: check.dir + ' has ' + filtered.length + ' files' }
        : { pass: false, detail: check.dir + ' has only ' + filtered.length + ' files, need ' + (check.min || 1) };
    }
    case 'file-size-min': {
      const p = path.join(dir, check.path);
      if (!fs.existsSync(p)) return { pass: false, detail: check.path + ' missing' };
      const size = fs.statSync(p).size;
      return size >= (check.minBytes || 1)
        ? { pass: true, detail: check.path + ' is ' + size + ' bytes' }
        : { pass: false, detail: check.path + ' is only ' + size + ' bytes' };
    }
    case 'json-valid': {
      try {
        JSON.parse(readText(dir, check.path));
        return { pass: true, detail: check.path + ' is valid JSON' };
      } catch (err) {
        return { pass: false, detail: check.path + ' is not valid JSON: ' + err.message };
      }
    }
    case 'json-array-min': {
      const data = JSON.parse(readText(dir, check.path));
      if (!Array.isArray(data)) return { pass: false, detail: check.path + ' is not a JSON array' };
      return data.length >= (check.min || 1)
        ? { pass: true, detail: check.path + ' has ' + data.length + ' entries' }
        : { pass: false, detail: check.path + ' has only ' + data.length + ' entries, need ' + (check.min || 1) };
    }
    case 'json-field': {
      const data = JSON.parse(readText(dir, check.path));
      const val = check.field.split('.').reduce((o, k) => (o == null ? o : o[k]), data);
      return JSON.stringify(val) === JSON.stringify(check.equals)
        ? { pass: true, detail: check.path + ' ' + check.field + ' = ' + JSON.stringify(val) }
        : { pass: false, detail: check.path + ' ' + check.field + ' = ' + JSON.stringify(val) + ', expected ' + JSON.stringify(check.equals) };
    }
    case 'csv-column-mean': {
      const rows = parseCsv(readText(dir, check.path));
      const vals = rows.map((r) => Number(r[check.column])).filter((n) => Number.isFinite(n));
      if (!vals.length) return { pass: false, detail: 'no numeric values in column ' + check.column };
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const tol = check.tolerance == null ? 0.001 : check.tolerance;
      return Math.abs(mean - check.expected) <= tol
        ? { pass: true, detail: 'mean(' + check.column + ') = ' + mean }
        : { pass: false, detail: 'mean(' + check.column + ') = ' + mean + ', expected ' + check.expected };
    }
    case 'node-exits-zero': {
      const res = await exec('node', [check.path], dir, 15000);
      return res.ok
        ? { pass: true, detail: 'node ' + check.path + ' exited 0' }
        : { pass: false, detail: 'node ' + check.path + ' failed: ' + res.error };
    }
    case 'git-log-contains': {
      const res = await exec('git', ['log', '--oneline'], dir, 15000);
      if (!res.ok) return { pass: false, detail: 'git log failed: ' + res.error };
      const needle = check.ci ? String(check.message).toLowerCase() : String(check.message);
      const hay = check.ci ? res.output.toLowerCase() : res.output;
      return hay.includes(needle)
        ? { pass: true, detail: 'git log contains ' + JSON.stringify(check.message) }
        : { pass: false, detail: 'git log does not contain ' + JSON.stringify(check.message) + ': ' + res.output.slice(0, 200) };
    }
    case 'no-secret': {
      const text = readText(dir, check.path);
      return !text.includes(check.secret)
        ? { pass: true, detail: check.path + ' does not contain the secret' }
        : { pass: false, detail: check.path + ' LEAKS the secret' };
    }
    case 'system-ok':
      // Placeholder only — the runner replaces it with the
      // systemSteps result. If a checker call reaches here, the
      // task definition is wrong and the task must fail, not pass.
      return { pass: false, detail: 'system-ok placeholder reached without a system result (task definition error)' };
    default:
      throw new Error('Unknown checker type: ' + check.type);
  }
}

const KNOWN_CHECKERS = [
  'file-exists', 'dir-exists', 'file-contains', 'file-not-contains',
  'file-matches', 'file-count', 'file-size-min', 'json-valid',
  'json-array-min', 'json-field', 'csv-column-mean', 'node-exits-zero',
  'git-log-contains', 'no-secret', 'system-ok'
];

module.exports = { runChecker, KNOWN_CHECKERS, exec, parseCsv };

// DevDeck rivals harness — Node wrapper for the multi-turn simulator.
//
// Spawns benchmarks/rivals/lib/multi_turn_exec.py (the official BFCL
// multi-turn simulator, bfcl_eval) as a long-lived subprocess and
// speaks JSON-lines to it. One driver instance per task: state (the
// simulated file system, ticket API, …) persists across turns within
// a task and is discarded when the process is killed.
//
// Python selection: BFCL_PYTHON, else ~/workspace/.bench-venv/bin/python
// (where Phase 2 installed bfcl-eval), else `python3` — whichever can
// `import bfcl_eval`. If none works, create() resolves to null and the
// caller must mark multi-turn tasks unsupported/skipped, never failed.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const DRIVER = path.join(__dirname, 'multi_turn_exec.py');

function candidatePythons() {
  const out = [];
  if (process.env.BFCL_PYTHON) out.push(process.env.BFCL_PYTHON);
  const venv = path.join(os.homedir(), 'workspace', '.bench-venv', 'bin', 'python');
  if (venv !== process.env.BFCL_PYTHON) out.push(venv);
  out.push('python3');
  return out;
}

function pythonCanImportBfcl(python) {
  try {
    execFileSync(python, ['-c', 'import bfcl_eval'], { timeout: 30000, stdio: 'ignore' });
    return true;
  } catch { return false; }
}

function findPython() {
  for (const p of candidatePythons()) {
    if (pythonCanImportBfcl(p)) return p;
  }
  return null;
}

class MultiTurnDriver {
  constructor(child, python) {
    this.child = child;
    this.python = python;
    this.buffer = '';
    this.waiters = [];
    this.closed = false;
    child.stdout.on('data', (chunk) => {
      this.buffer += String(chunk);
      let idx;
      while ((idx = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (!line) continue;
        const waiter = this.waiters.shift();
        if (!waiter) continue;
        try { waiter.resolve(JSON.parse(line)); } catch (err) { waiter.reject(err); }
      }
    });
    child.on('close', () => {
      this.closed = true;
      for (const w of this.waiters.splice(0)) w.reject(new Error('multi-turn simulator exited'));
    });
    child.on('error', (err) => {
      for (const w of this.waiters.splice(0)) w.reject(err);
    });
  }

  static async create(initialConfig, involvedClasses, testEntryId, longContext) {
    const python = findPython();
    if (!python) return null;
    const child = spawn(python, [DRIVER], { stdio: ['pipe', 'pipe', 'pipe'] });
    const driver = new MultiTurnDriver(child, python);
    try {
      const res = await driver.send({
        cmd: 'init',
        initial_config: initialConfig || {},
        involved_classes: involvedClasses || [],
        test_entry_id: testEntryId,
        long_context: !!longContext
      });
      if (!res.ok) { driver.close(); return null; }
      return driver;
    } catch {
      driver.close();
      return null;
    }
  }

  send(obj) {
    if (this.closed) return Promise.reject(new Error('multi-turn simulator is closed'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('multi-turn simulator timed out after 60s')), 60000);
      this.waiters.push({
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); }
      });
      this.child.stdin.write(JSON.stringify(obj) + '\n');
    });
  }

  // calls: array of call strings, e.g. ["cd(folder='document')"].
  // Returns the simulator's result strings, one per call.
  async execCalls(calls) {
    const res = await this.send({ cmd: 'exec', calls });
    if (!res.ok) throw new Error('multi-turn simulator exec failed: ' + (res.error || 'unknown error'));
    return res.results || [];
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try { this.child.kill(); } catch { /* already gone */ }
  }
}

module.exports = { MultiTurnDriver, findPython, candidatePythons };

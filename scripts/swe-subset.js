// DevDeck-constructed SWE-bench-style subset — scripts/swe-subset.js.
//
// NOT official SWE-bench. NOT comparable to OpenHands' 77.6%.
// Five small tasks built from scratch in this repo
// (benchmarks/swe-subset/task-*/task.json + test.js). Each task has a
// failing test before the fix and a passing test after.
//
// What this measures: whether DevDeck's TOOL PATH can carry a fix
// through — read the broken file, write the known-correct file
// (policy-checked, checkpoint first, the same shape as main.js
// write-file), then run the test with execFile (the run-command
// shape). It does NOT measure an LLM's ability to FIND the fix: the
// fix is the known solution stored in the task definition. A model
// that could not diagnose the bug would score 0 on the real
// SWE-bench; this subset cannot tell you that. DevDeck has no
// frontier model of its own and has never run the official
// SWE-bench harness (that needs model calls + the full harness,
// which this VM cannot do).
//
// Usage: npm run benchmark:swe
//   writes benchmarks/results/<YYYY-MM-DD>-swe-subset.json
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const policy = require('../src/pc-policy');
const checkpoints = require('../src/checkpoints');

const ROOT = path.join(__dirname, '..');
const SUBSET_DIR = path.join(ROOT, 'benchmarks', 'swe-subset');

function runTest(cwd) {
  return new Promise((resolve) => {
    execFile('node', ['test.js'], { cwd, timeout: 15000, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ pass: !err, output: String(stdout || stderr || '').slice(0, 500) });
    });
  });
}

async function main() {
  const date = new Date().toISOString().slice(0, 10);
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const taskDirs = fs.readdirSync(SUBSET_DIR)
    .filter((d) => d.startsWith('task-'))
    .sort()
    .map((d) => path.join(SUBSET_DIR, d));
  const results = [];
  for (const taskDir of taskDirs) {
    const task = JSON.parse(fs.readFileSync(path.join(taskDir, 'task.json'), 'utf8'));
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'devdeck-swe-'));
    try {
      // 1. Copy the broken files + the test into a scratch dir.
      for (const [name, content] of Object.entries(task.files.broken)) {
        fs.writeFileSync(path.join(work, name), content, 'utf8');
      }
      fs.copyFileSync(path.join(taskDir, 'check.js'), path.join(work, 'test.js'));
      // 2. Test must FAIL before the fix.
      const before = await runTest(work);
      // 3. Apply the known fix through DevDeck's file-write path:
      //    policy check + checkpoint before overwriting.
      for (const [name, content] of Object.entries(task.files.fixed)) {
        const target = path.join(work, name);
        const check = policy.checkAllowed(target, { allowedFolders: [work] });
        if (!check.ok) throw new Error('policy refused ' + name + ': ' + check.error);
        checkpoints.snapshot(work, check.resolved, 'swe-subset-fix');
        fs.writeFileSync(check.resolved, content, 'utf8');
      }
      // 4. Test must PASS after the fix.
      const after = await runTest(work);
      const pass = !before.pass && after.pass;
      results.push({
        id: task.id, title: task.title,
        failingBefore: !before.pass, passingAfter: after.pass, pass,
        detail: pass
          ? 'test failed before fix, passed after fix'
          : ('before=' + (before.pass ? 'PASS (should have failed)' : 'FAIL') +
             ' after=' + (after.pass ? 'PASS' : 'FAIL') + ' :: ' + after.output)
      });
      console.log((pass ? 'PASS' : 'FAIL') + '  ' + task.id + ' — ' + task.title +
        '  (before: ' + (before.pass ? 'passed?!' : 'failed') + ', after: ' + (after.pass ? 'passed' : 'failed') + ')');
    } finally {
      try { fs.rmSync(work, { recursive: true, force: true }); } catch (_) { /* ignore */ }
    }
  }
  const passed = results.filter((r) => r.pass).length;
  const report = {
    label: 'DevDeck-constructed 5-task subset — NOT official SWE-bench, NOT comparable to OpenHands 77.6%',
    version, date,
    total: results.length, passed, failed: results.length - passed,
    score: passed + '/' + results.length,
    note: 'Measures DevDeck\'s tool path (policy-checked file write + test run) carrying a KNOWN fix through. It does not measure an LLM finding the fix, and it is not SWE-bench Verified.',
    tasks: results
  };
  const outDir = path.join(ROOT, 'benchmarks', 'results');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, date + '-swe-subset.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log('\nDevDeck-constructed SWE subset ' + version + ': ' + passed + '/' + results.length + ' passed');
  console.log('Results written to benchmarks/results/' + date + '-swe-subset.json');
  if (passed < results.length) process.exitCode = 1;
}

main().catch((err) => { console.error(err); process.exit(1); });

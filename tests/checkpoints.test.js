// DevDeck tests — checkpoints (undo snapshots).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const checkpoints = require('../src/checkpoints');

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'devdeck-cp-')); }

test('checkpoints: snapshot stores content and list finds it', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'notes.txt');
  fs.writeFileSync(file, 'hello world');
  const id = checkpoints.snapshot(dir, file, 'write-file');
  assert.ok(id && id.startsWith('cp-'));
  const list = checkpoints.list(dir);
  assert.equal(list.length, 1);
  assert.equal(list[0].path, file);
  const cp = checkpoints.read(dir, id);
  assert.equal(Buffer.from(cp.contentBase64, 'base64').toString('utf8'), 'hello world');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('checkpoints: snapshot of a missing file records exists=false', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'not-there.txt');
  const id = checkpoints.snapshot(dir, file, 'delete-path');
  assert.ok(id);
  const cp = checkpoints.read(dir, id);
  assert.equal(cp.exists, false);
  assert.equal(cp.contentBase64, null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('checkpoints: files over 200 KB are recorded without content', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'big.txt');
  fs.writeFileSync(file, 'x'.repeat(300000));
  const id = checkpoints.snapshot(dir, file, 'write-file');
  const cp = checkpoints.read(dir, id);
  assert.equal(cp.contentBase64, null, 'oversized content must not be snapshotted');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('checkpoints: unknown id returns null, and ids are sanitised', () => {
  const dir = tmpDir();
  assert.equal(checkpoints.read(dir, 'nope'), null);
  assert.equal(checkpoints.read(dir, '../../etc/passwd'), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

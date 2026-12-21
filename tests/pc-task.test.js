// Regression tests for the three real-Windows-test bugs (2026-12-19):
// 1. folder/file name parser swallowed "on Desktop called" into the name
// 2. multi-step task reported "Done" when a step had not completed
// 3. (dialog re-render — renderer-side, covered by wiring checks below)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const pcTask = require('../src/pc-task');

const PATHS = { desktop: 'C:\\Users\\shaim\\Desktop', documents: 'C:\\Users\\shaim\\Documents' };
const parse = (t) => pcTask.parsePcInstruction(t, PATHS);

// --- Bug 1: name extraction, every ordering ---
test('bug1: suggestion-chip phrasing parses folder name + location', () => {
  const steps = parse('Create a folder on Desktop called DevDeck Notes and make todo.txt inside it');
  assert.equal(steps.length, 2);
  assert.equal(steps[0].params.path, 'C:\\Users\\shaim\\Desktop\\DevDeck Notes');
  assert.equal(steps[1].params.path, 'C:\\Users\\shaim\\Desktop\\DevDeck Notes\\todo.txt');
});
test('bug1: called X on Desktop / named X in Documents / quoted / bare X on Desktop', () => {
  assert.equal(parse('create a folder called Notes on Desktop')[0].params.path, PATHS.desktop + '\\Notes');
  assert.equal(parse('create a folder named Reports in Documents')[0].params.path, PATHS.documents + '\\Reports');
  assert.equal(parse('create a folder "My Stuff" on Desktop')[0].params.path, PATHS.desktop + '\\My Stuff');
  assert.equal(parse('create a folder Notes on Desktop')[0].params.path, PATHS.desktop + '\\Notes');
  assert.equal(parse('create a folder on the Desktop called Notes')[0].params.path, PATHS.desktop + '\\Notes');
});
test('bug1 sibling: file location-first and make-a-file-called', () => {
  assert.equal(parse('create a file on Desktop called todo.txt')[0].params.path, PATHS.desktop + '\\todo.txt');
  const steps = parse('create a folder on Desktop called Notes and make a file called todo.txt inside it');
  assert.equal(steps[1].params.path, PATHS.desktop + '\\Notes\\todo.txt');
});
test('bug1 sibling: delete/read location-first', () => {
  assert.equal(parse('delete the file on Desktop called old.txt')[0].params.path, PATHS.desktop + '\\old.txt');
  assert.equal(parse('read the file on Desktop called notes.txt')[0].params.path, PATHS.desktop + '\\notes.txt');
  assert.equal(parse('delete the file old.txt from Desktop')[0].params.path, PATHS.desktop + '\\old.txt');
});
test('parser: existing forms still work, chat still not a task', () => {
  const s = parse('create a file called todo.txt on Desktop with the text Buy milk');
  assert.equal(s[0].params.path, PATHS.desktop + '\\todo.txt');
  assert.equal(s[0].params.content, 'Buy milk');
  assert.equal(parse('create a plan for my app'), null);
  assert.equal(parse('hello, how are you'), null);
  assert.equal(parse('list files on Desktop')[0].action, 'list-files');
  assert.equal(parse('open Notepad')[0].params.app, 'notepad');
});

// --- Bug 2: honest headline + verified effects ---
test('bug2: headline only says Done when every step completed', () => {
  assert.match(pcTask.reportHeadline('Deck', 2, 2), /^Done/);
  assert.match(pcTask.reportHeadline('Deck', 1, 2), /^Partly done — 1 of 2/);
  assert.match(pcTask.reportHeadline('Deck', 0, 2), /did not work/);
});
test('bug2: verifyEffect catches a write that never landed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devdeck-verify-'));
  const missing = path.join(dir, 'todo.txt');
  assert.match(pcTask.verifyEffect('write-file', missing, fs.statSync), /NOT done/);
  fs.writeFileSync(missing, '');
  assert.equal(pcTask.verifyEffect('write-file', missing, fs.statSync), null);
  assert.match(pcTask.verifyEffect('create-folder', missing, fs.statSync), /not a folder/);
  assert.match(pcTask.verifyEffect('delete-file', missing, fs.statSync), /still there/);
  fs.rmSync(missing);
  assert.equal(pcTask.verifyEffect('delete-file', missing, fs.statSync), null);
  assert.equal(pcTask.verifyEffect('list-files', dir, fs.statSync), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

// --- Bug 3 + wiring: dialog queue, deferred log renders, expiry ---
test('bug3 wiring: confirm dialog queues, logs defer while open, expiry closes it', () => {
  const renderer = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer.js'), 'utf8');
  assert.ok(renderer.includes('confirmQueue'), 'showConfirm must queue instead of overwriting one resolver');
  assert.ok(renderer.includes('confirmOpen'), 'log renders must defer while the confirm dialog is open');
  assert.ok(renderer.includes('onApprovalExpired'), 'renderer must close the dialog when main-side approval expires');
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.ok(main.includes('bridge:approval-expired'), 'main must tell the renderer when an approval times out');
  assert.ok(main.includes('verifyEffect'), 'main must verify mutating effects before reporting ok');
});

'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const cfg = JSON.parse(fs.readFileSync('./config.json', 'utf8'));
assert.equal(cfg.name, 'devdeck');
assert.equal(cfg.port, 49200);
console.log('task-05 test passed');

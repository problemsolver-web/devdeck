'use strict';
const assert = require('node:assert/strict');
const mod = require('./greet.js');
assert.equal(typeof mod.shout, 'function', 'shout must be exported');
assert.equal(mod.shout('deck'), 'DECK!');
assert.equal(mod.greet('Polash'), 'Hello, Polash!');
console.log('task-02 test passed');

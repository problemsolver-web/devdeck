'use strict';
const assert = require('node:assert/strict');
const { sum } = require('./sum.js');
assert.equal(sum([1, 2, 3]), 6);
assert.equal(sum([]), 0);
assert.equal(sum([10]), 10);
console.log('task-01 test passed');

'use strict';
const assert = require('node:assert/strict');
const { divide } = require('./calc.js');
assert.equal(divide(10, 2), 5);
assert.throws(() => divide(1, 0), /Division by zero/);
console.log('task-04 test passed');

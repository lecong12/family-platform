const test = require('node:test');
const assert = require('node:assert/strict');
const { extractBearerToken, isValidUserId } = require('../middleware/auth');

test('extractBearerToken accepts normal and repeated Bearer prefixes', () => {
    assert.equal(extractBearerToken('Bearer abc.def.ghi'), 'abc.def.ghi');
    assert.equal(extractBearerToken('  bearer   abc.def.ghi  '), 'abc.def.ghi');
    assert.equal(extractBearerToken('Bearer Bearer abc.def.ghi'), 'abc.def.ghi');
});

test('extractBearerToken rejects missing or non-string authorization values', () => {
    assert.equal(extractBearerToken(''), '');
    assert.equal(extractBearerToken(null), '');
    assert.equal(extractBearerToken(undefined), '');
});

test('isValidUserId accepts a 24-character hexadecimal ObjectId', () => {
    assert.equal(isValidUserId('507f1f77bcf86cd799439011'), true);
    assert.equal(isValidUserId('ABCDEF0123456789abcdef01'), true);
});

test('isValidUserId rejects malformed identifiers', () => {
    assert.equal(isValidUserId(''), false);
    assert.equal(isValidUserId('507f1f77bcf86cd79943901'), false);
    assert.equal(isValidUserId('507f1f77bcf86cd79943901z'), false);
    assert.equal(isValidUserId(null), false);
});

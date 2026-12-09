const test = require('node:test');
const assert = require('node:assert/strict');
const { canViewGenealogy } = require('../utils/access-policy');

test('requires explicit approval for viewers and branch editors', () => {
    assert.equal(canViewGenealogy({ role: 'viewer' }), false);
    assert.equal(canViewGenealogy({ role: 'branch_1' }), false);
    assert.equal(canViewGenealogy({ role: 'viewer', accessApproved: true }), true);
    assert.equal(canViewGenealogy({ role: 'branch_1', accessApproved: true }), true);
});

test('preserves admin and owner access while requiring database role data', () => {
    assert.equal(canViewGenealogy({ role: 'admin' }), true);
    assert.equal(canViewGenealogy({ role: 'owner' }), true);
    assert.equal(canViewGenealogy({}), false);
});

test('allows platform super administrators to reach platform-scoped endpoints', () => {
    assert.equal(canViewGenealogy({ platformRole: 'super_admin', role: 'viewer' }), true);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    normalizeEmail,
    isValidEmail,
    createSignedState,
    verifySignedState
} = require('../utils/google-oauth-state');

const SECRET = 'test-secret-with-at-least-32-characters-long';

test('normalizes Google email addresses consistently', () => {
    assert.equal(normalizeEmail('  User.Name+tag@Example.COM  '), 'user.name+tag@example.com');
    assert.equal(normalizeEmail(null), '');
    assert.equal(isValidEmail('user@example.com'), true);
    assert.equal(isValidEmail('not-an-email'), false);
});

test('signed OAuth state round-trips and protects the next path', () => {
    const state = createSignedState({ next: '/workspaces.html' }, SECRET);
    const payload = verifySignedState(state, SECRET);
    assert.equal(payload.next, '/workspaces.html');
    assert.ok(payload.exp > payload.iat);
});

test('signed OAuth state rejects tampering, invalid signatures and malformed values', () => {
    const state = createSignedState({ next: '/' }, SECRET);
    const [body, signature] = state.split('.');
    assert.equal(verifySignedState(body + '.' + (signature === 'x' ? 'y' : 'x'), SECRET), null);
    assert.equal(verifySignedState(state, 'another-secret-that-is-also-long-enough'), null);
    assert.equal(verifySignedState('malformed', SECRET), null);
    assert.equal(verifySignedState(null, SECRET), null);
});

test('OAuth state requires a sufficiently long signing secret', () => {
    assert.throws(() => createSignedState({}, 'short'));
});

const test = require('node:test');
const assert = require('node:assert/strict');
const { sameMemberData } = require('../utils/member-audit-compare');
const { toPlainSnapshot, getActorDisplayName } = require('../utils/member-audit');

test('snapshot comparison ignores MongoDB identity and version metadata', () => {
    assert.equal(sameMemberData(
        { _id: 'first', __v: 1, id: '100', full_name: 'Lê Công A' },
        { _id: 'second', __v: 9, id: '100', full_name: 'Lê Công A' }
    ), true);
});

test('snapshot comparison detects any genealogy field change', () => {
    assert.equal(sameMemberData(
        { id: '100', fid: '10', mid: '20' },
        { id: '100', fid: '11', mid: '20' }
    ), false);
});

test('snapshot comparison distinguishes a missing member from a saved member', () => {
    assert.equal(sameMemberData(null, { id: '100' }), false);
    assert.equal(sameMemberData(null, null), true);
});

test('plain snapshots preserve member fields while removing Mongoose version metadata', () => {
    const source = { _id: 'mongo-id', id: '100', full_name: 'Lê Công A', __v: 4 };
    const snapshot = toPlainSnapshot(source);
    assert.deepEqual(snapshot, { _id: 'mongo-id', id: '100', full_name: 'Lê Công A' });
    assert.equal(source.__v, 4);
});

test('audit actor uses display name and email instead of generated Google username', () => {
    assert.equal(getActorDisplayName({ username: 'google_84ac51c2be8461b3', displayName: 'Nguyễn Văn An', email: 'an@example.com' }), 'Nguyễn Văn An (an@example.com)');
});
test('audit actor falls back to email when display name is unavailable', () => {
    assert.equal(getActorDisplayName({ username: 'google_84ac51c2be8461b3', email: 'an@example.com' }), 'an@example.com');
});
test('audit actor never exposes generated Google hash as account name', () => {
    assert.equal(getActorDisplayName({ username: 'google_84ac51c2be8461b3' }), 'Tài khoản Google (chưa cập nhật tên)');
});

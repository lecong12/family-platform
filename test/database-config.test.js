const test = require('node:test');
const assert = require('node:assert/strict');
const { EXPECTED_DB_NAME, validateMongoUri } = require('../utils/database');

test('MongoDB configuration is pinned to the dedicated Platform database', () => {
    const uri = `mongodb+srv://platform_user:encoded%40password@cluster0.example.mongodb.net/${EXPECTED_DB_NAME}?retryWrites=true&w=majority`;
    assert.equal(validateMongoUri(uri), uri);
});

test('MongoDB configuration rejects a missing URI', () => {
    assert.throws(() => validateMongoUri(''), /MONGO_URI is not configured/);
});

test('MongoDB configuration rejects a URI targeting another database', () => {
    const uri = 'mongodb+srv://platform_user:password@cluster0.example.mongodb.net/family-app';
    assert.throws(() => validateMongoUri(uri), /must target the dedicated database/);
});

test('MongoDB configuration rejects malformed and unsupported connection strings', () => {
    assert.throws(() => validateMongoUri('not-a-uri'), /not a valid MongoDB connection string/);
    assert.throws(() => validateMongoUri('https://example.com/family_platform_db'), /must use mongodb/);
});

test('MongoDB configuration requires an explicit database path', () => {
    const uri = 'mongodb+srv://platform_user:password@cluster0.example.mongodb.net/';
    assert.throws(() => validateMongoUri(uri), /must target the dedicated database/);
});

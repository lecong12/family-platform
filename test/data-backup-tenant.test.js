process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-jwt-secret-32-characters-minimum';
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const backupRouter = require('../routes/data-backup');
const { validateBackup, checksum, collectionNames } = backupRouter._test;

const clanA = new mongoose.Types.ObjectId();
const clanB = new mongoose.Types.ObjectId();

function makeBackup(clanId) {
    const backup = {
        format: 'family-platform-clan-backup',
        version: 2,
        clanId: String(clanId),
        collections: Object.fromEntries(collectionNames.map(name => [
            name,
            [{ _id: new mongoose.Types.ObjectId(), clanId: { $familyType: 'ObjectId', value: String(clanId) } }]
        ]))
    };
    backup.checksum = checksum(backup);
    return backup;
}

test('recognizes clanId encoded as ObjectId in a generated backup', () => {
    const backup = makeBackup(clanA);
    assert.equal(validateBackup(backup, clanA).ok, true);
});

test('rejects a backup created for a different clan', () => {
    assert.equal(validateBackup(makeBackup(clanA), clanB).status, 403);
});

test('rejects legacy whole-platform backups', () => {
    assert.equal(validateBackup({ format: 'family-app-backup', version: 1 }, clanA).status, 400);
});

test('rejects checksum tampering', () => {
    const backup = makeBackup(clanA);
    backup.collections[collectionNames[0]][0].tampered = true;
    assert.equal(validateBackup(backup, clanA).status, 400);
});

test('rejects records without clanId or with another clanId even if checksum is recomputed', () => {
    const backup = makeBackup(clanA);
    backup.collections[collectionNames[0]].push({ _id: new mongoose.Types.ObjectId() });
    backup.checksum = checksum(backup);
    assert.equal(validateBackup(backup, clanA).status, 400);

    const forged = makeBackup(clanA);
    forged.collections[collectionNames[0]][0].clanId.value = String(clanB);
    forged.checksum = checksum(forged);
    assert.equal(validateBackup(forged, clanA).status, 400);
});

test('rejects added or omitted collection names', () => {
    const backup = makeBackup(clanA);
    backup.collections.users = [];
    backup.checksum = checksum(backup);
    assert.equal(validateBackup(backup, clanA).status, 400);
});

test('keeps audit logs out of the restore replacement set', () => {
    assert.equal(backupRouter._test.restoreNames.includes('member_audits'), false);
});

test('fails closed while any included data model has not been tenant-scoped', () => {
    assert.ok(backupRouter._test.modelsMissingClanId.length > 0);
    assert.ok(backupRouter._test.modelsMissingClanId.includes('Member'));
});

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const crypto = require('node:crypto');

const checksum = payload => {
    const copy = { ...payload };
    delete copy.checksum;
    return crypto.createHash('sha256').update(JSON.stringify(copy)).digest('hex');
};

const makeBackup = (clanId, names = ['archives', 'members']) => {
    const backup = {
        format: 'family-platform-clan-backup',
        version: 2,
        clanId,
        collections: Object.fromEntries(names.map(name => [name, [{ _id: 'row-' + name, clanId }]]))
    };
    backup.checksum = checksum(backup);
    return backup;
};

const validate = (backup, activeClanId, names = ['archives', 'members']) => {
    if (!backup || backup.format !== 'family-platform-clan-backup' || backup.version !== 2) {
        return { ok: false, status: 400 };
    }
    if (!mongoose.isValidObjectId(backup.clanId) || String(backup.clanId) !== String(activeClanId)) {
        return { ok: false, status: 403 };
    }
    if (!backup.collections || typeof backup.collections !== 'object' || Array.isArray(backup.collections)) {
        return { ok: false, status: 400 };
    }
    if (checksum(backup) !== backup.checksum) return { ok: false, status: 400 };
    if (JSON.stringify(Object.keys(backup.collections).sort()) !== JSON.stringify([...names].sort())) {
        return { ok: false, status: 400 };
    }
    for (const name of names) {
        if (!Array.isArray(backup.collections[name]) ||
            backup.collections[name].some(row => !row || String(row.clanId || '') !== String(activeClanId))) {
            return { ok: false, status: 400 };
        }
    }
    return { ok: true };
};

const clanA = new mongoose.Types.ObjectId().toString();
const clanB = new mongoose.Types.ObjectId().toString();

test('accepts only a valid backup for the active clan', () => {
    assert.deepEqual(validate(makeBackup(clanA), clanA), { ok: true });
});

test('rejects backup belonging to another clan', () => {
    assert.equal(validate(makeBackup(clanA), clanB).status, 403);
});

test('rejects legacy whole-platform backup format', () => {
    assert.equal(validate({ format: 'family-app-backup', version: 1 }, clanA).status, 400);
});

test('rejects checksum tampering', () => {
    const backup = makeBackup(clanA);
    backup.collections.members[0].full_name = 'Tampered';
    assert.equal(validate(backup, clanA).status, 400);
});

test('rejects records missing tenant ownership or forged cross-clan records', () => {
    const backup = makeBackup(clanA);
    backup.collections.members.push({ _id: 'foreign-row', clanId: clanB });
    backup.checksum = checksum(backup);
    assert.equal(validate(backup, clanA).status, 400);
});

test('rejects unexpected collections to prevent arbitrary collection restore', () => {
    const backup = makeBackup(clanA);
    backup.collections.users = [];
    backup.checksum = checksum(backup);
    assert.equal(validate(backup, clanA).status, 400);
});

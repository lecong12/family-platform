const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Clan = require('../models/Clan');
const ClanMembership = require('../models/ClanMembership');

test('Clan validates tenant identity and per-clan Google Sheets configuration', () => {
    const clan = new Clan({
        name: 'Dòng họ thử nghiệm',
        slug: 'dong-ho-thu-nghiem',
        createdBy: new mongoose.Types.ObjectId(),
        googleSheets: { enabled: true, spreadsheetId: 'test-sheet-id' }
    });
    assert.equal(clan.validateSync(), undefined);
    assert.equal(clan.googleSheets.enabled, true);
    assert.equal(clan.googleSheets.spreadsheetId, 'test-sheet-id');
});

test('Clan rejects invalid slug and unsupported status', () => {
    const clan = new Clan({
        name: 'Dòng họ thử nghiệm',
        slug: 'Tên không hợp lệ',
        status: 'open',
        createdBy: new mongoose.Types.ObjectId()
    });
    const error = clan.validateSync();
    assert.ok(error);
    assert.ok(error.errors.slug);
    assert.ok(error.errors.status);
});

test('ClanMembership supports distinct roles and requires tenant and user references', () => {
    const membership = new ClanMembership({
        clanId: new mongoose.Types.ObjectId(),
        userId: new mongoose.Types.ObjectId(),
        role: 'editor',
        status: 'active'
    });
    assert.equal(membership.validateSync(), undefined);
    assert.equal(membership.role, 'editor');
});

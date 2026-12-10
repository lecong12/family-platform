const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const route = fs.readFileSync(path.join(__dirname, '../routes/platform.js'), 'utf8');
const adminUi = fs.readFileSync(path.join(__dirname, '../public/js/platform-admin.js'), 'utf8');

test('super-admin destructive endpoints are protected by platform role middleware', () => {
    for (const endpoint of [
        "router.get('/clans/:clanId/data-management', isSuperAdmin",
        "router.post('/clans/:clanId/data-backup', isSuperAdmin",
        "router.post('/clans/:clanId/delete-data', isSuperAdmin",
        "router.post('/clans/:clanId/delete-clan', isSuperAdmin"
    ]) assert.ok(route.includes(endpoint), 'Missing protected endpoint: ' + endpoint);
});

test('tenant deletion always scopes every collection operation to the selected clan ObjectId', () => {
    assert.match(route, /deleteMany\(\{ clanId: clan\._id \}, \{ session \}\)/);
    assert.match(route, /find\(\{ clanId: clan\._id \}\)\.toArray\(\)/);
    assert.ok(route.includes("'platform_clan_backups'"));
    assert.ok(route.includes("'platform_data_audit'"));
});

test('destructive operations require a matching backup and exact clan name, without a second phrase prompt', () => {
    assert.ok(route.includes('_id: new mongoose.Types.ObjectId(req.body.backupId), clanId: clan._id'));
    assert.ok(route.includes("String(req.body?.confirmName || '').trim() !== clan.name"));
    assert.ok(!route.includes('req.body?.confirmation'));
    assert.ok(!adminUi.includes('typedPhrase'));
    assert.ok(!adminUi.includes('XOA DU LIEU'));
});

test('admin UI downloads a backup before submitting a destructive request', () => {
    const backupCall = adminUi.indexOf('await downloadClanBackup(clanId)');
    const deleteCall = adminUi.indexOf("const result=await api('/clans/'+encodeURIComponent(clanId)+endpoint");
    assert.ok(backupCall >= 0 && deleteCall > backupCall);
    assert.ok(adminUi.includes('data-manage-mode="members"'));
    assert.ok(adminUi.includes('data-manage-mode="all"'));
    assert.ok(adminUi.includes('data-manage-mode="clan"'));
});

const authRoute = fs.readFileSync(path.join(__dirname, '../routes/auth.js'), 'utf8');
test('Google login sends the sole platform super-admin directly to the platform control center', () => {
    assert.ok(authRoute.includes("landingPath: isSuperAdmin ? '/platform.html' : '/workspaces.html'"));
});

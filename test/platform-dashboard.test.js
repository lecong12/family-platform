const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('platform overview is super-admin-only and aggregates by explicit clan scope', () => {
    const source = fs.readFileSync(path.join(__dirname, '../routes/platform.js'), 'utf8');
    const start = source.indexOf("router.get('/overview', isSuperAdmin");
    const end = source.indexOf("router.get('/clans', isSuperAdmin", start);
    assert.ok(start >= 0 && end > start, 'overview endpoint must be registered before clan list');
    const route = source.slice(start, end);
    assert.ok(route.includes('const inScope = { clanId: { $in: clanIds } }'));
    for (const collection of ["'members'", "'archive_items'", "'posts'", "'mapfeatures'"]) {
        assert.ok(route.includes('db.collection('+collection+')'), 'Missing aggregate collection: '+collection);
    }
    assert.ok(route.includes('ClanMembership.aggregate(['));
    assert.ok(route.includes('statsByClan'));
    assert.ok(route.includes('statusCounts'));
});

test('platform dashboard renders live KPI, status and tenant summary containers', () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/platform.html'), 'utf8');
    const script = fs.readFileSync(path.join(__dirname, '../public/js/platform-admin.js'), 'utf8');
    for (const id of ['kpi-clans','kpi-members','kpi-users','kpi-content','status-chart','health-list','clans']) {
        assert.ok(html.includes('id="'+id+'"'), 'Missing dashboard container '+id);
    }
    assert.ok(script.includes("api('/overview')"));
    assert.ok(script.includes('renderOverview(overview)'));
    assert.ok(script.includes('renderClans(clanData.clans'));
    assert.ok(html.includes('@media(max-width:560px)'));
    assert.match(html, /\.hero\{[^}]*position:relative/);
    assert.match(html, /body\.platform-page >header \{ position: sticky; top: 0; z-index: 20;/);
    assert.ok(script.includes("textContent=accountEmail||'Tài khoản quản trị'"));
    assert.ok(!script.includes("(localStorage.getItem('userName')||'')+(localStorage.getItem('userEmail')"));
});

test('Google Sheets configuration verifies access and required tabs before saving', () => {
 const routes = fs.readFileSync(path.join(__dirname, '../routes/platform.js'), 'utf8');
 const script = fs.readFileSync(path.join(__dirname, '../public/js/platform-admin.js'), 'utf8');
 assert.ok(routes.includes('verifyClanSpreadsheet(spreadsheetId)'));
 assert.ok(routes.includes("['Data', 'dData']"));
 assert.ok(routes.includes("'googleSheets.lastSyncMessage'"));
 assert.ok(script.includes('Lưu và kiểm tra kết nối'));
 assert.ok(script.includes('Đang kiểm tra quyền truy cập'));
});

test('clan invitation panel loads invitations as code, not rendered text', () => {
    const script = fs.readFileSync(path.join(__dirname, '../public/js/platform-admin.js'), 'utf8');
    assert.ok(script.includes("</div>';loadInvitations(id).catch(error=>"));
    assert.ok(!script.includes('</div>loadInvitations(id).catch(error=>setMessage'));
    assert.ok(script.includes('Mở Gia phả'));
    assert.ok(!script.includes('>Mở không gian</button>'));
});

test('invitation acceptance endpoint validates token and invited Google email', () => {
    const authRoutes = fs.readFileSync(path.join(__dirname, '../routes/auth.js'), 'utf8');
    const start = authRoutes.indexOf("router.post('/invitations/accept', auth");
    const end = authRoutes.indexOf("module.exports = router", start);
    assert.ok(start >= 0 && end > start, 'authenticated invitation acceptance endpoint must exist');
    const route = authRoutes.slice(start, end);
    for (const expected of ['tokenHash', "status: 'pending'", 'expiresAt', 'normalizeEmail(user.email)', 'acceptedBy', 'ClanMembership.findOneAndUpdate']) {
        assert.ok(route.includes(expected), 'Missing invitation safety check: ' + expected);
    }
});

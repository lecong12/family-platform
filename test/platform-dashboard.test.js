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
    assert.match(route, /const inScope = \{ clanId: \{ \$in: clanIds \} \}/);
    for (const collection of ["'members'", "'archive_items'", "'posts'", "'mapfeatures'"]) {
        assert.ok(route.includes("db.collection("+collection+")"), 'Missing aggregate collection: '+collection);
    }
    assert.match(route, /ClanMembership\.aggregate\(\[/);
    assert.match(route, /statsByClan/);
    assert.match(route, /statusCounts/);
    assert.match(route, /router\.get\('\\/overview', isSuperAdmin/);
});

test('platform dashboard renders live KPI, status and tenant summary containers', () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/platform.html'), 'utf8');
    const script = fs.readFileSync(path.join(__dirname, '../public/js/platform-admin.js'), 'utf8');
    for (const id of ['kpi-clans','kpi-members','kpi-users','kpi-content','status-chart','health-list','clans']) {
        assert.ok(html.includes('id="'+id+'"'), 'Missing dashboard container '+id);
    }
    assert.match(script, /api\('\\/overview'\)/);
    assert.match(script, /renderOverview\(overview\)/);
    assert.match(script, /renderClans\(clanData\.clans/);
    assert.match(html, /@media\(max-width:560px\)/);
});

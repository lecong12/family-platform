const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('viewer membership never inherits a legacy account administrator role', () => {
    const source = fs.readFileSync(path.join(__dirname, '../routes/platform.js'), 'utf8');
    assert.match(source, /membership\.role === 'viewer' \? 'viewer'/);
    assert.doesNotMatch(source, /membership\.role === 'viewer' \? legacyPermissions\.role/);
});

test('main bootstrap refreshes its local token after selecting a clan workspace', () => {
    const source = fs.readFileSync(path.join(__dirname, '../public/js/main.js'), 'utf8');
    const selected = source.indexOf('const workspaceReady = await ensureActiveClanWorkspace(token)');
    const refreshed = source.indexOf("token = localStorage.getItem('token') || token", selected);
    const switcher = source.indexOf('addClanWorkspaceSwitcher()', selected);
    assert.ok(selected >= 0);
    assert.ok(refreshed > selected);
    assert.ok(switcher > refreshed);
    assert.match(source.slice(refreshed, switcher), /userRole = localStorage\.getItem\('userRole'\) \|\| userRole/);
});


test('map feature writes require an active clan owner or editor role', () => {
    const source = fs.readFileSync(path.join(__dirname, '../routes/map.js'), 'utf8');
    for (const route of [
        "router.post('/features', tenantAuth, requireClanRole('clan_owner', 'editor')",
        "router.put('/features/:id', tenantAuth, requireClanRole('clan_owner', 'editor')",
        "router.delete('/features/:id', tenantAuth, requireClanRole('clan_owner', 'editor')"
    ]) assert.ok(source.includes(route), 'Missing clan role guard: ' + route);
    assert.match(source, /const \{ requireClanRole \} = require\('\.\.\/middleware\/clan-context'\)/);
});


test('post creation, editing and deletion require an active clan owner or editor', () => {
    const source = fs.readFileSync(path.join(__dirname, '../routes/posts.js'), 'utf8');
    assert.match(source, /router\.post\('\/', tenantAuth, requireClanRole\('clan_owner', 'editor'\), uploadPostPhoto\.fields/);
    assert.match(source, /router\.put\('\/:id', tenantAuth, requireClanRole\('clan_owner', 'editor'\), uploadPostPhoto\.fields/);
    assert.match(source, /router\.delete\('\/:id', tenantAuth, requireClanRole\('clan_owner', 'editor'\), async/);
});

test('archive deletion uses the same permission gate as archive creation and editing', () => {
    const source = fs.readFileSync(path.join(__dirname, '../routes/archive.js'), 'utf8');
    assert.match(source, /router\.post\('\/', tenantAuth, requireArchiveEdit,/);
    assert.match(source, /router\.put\('\/:id', tenantAuth, requireArchiveEdit,/);
    assert.match(source, /router\.delete\('\/:id', tenantAuth, requireArchiveEdit,/);
});


test('platform membership management routes are declared once and use verified-account invitation flow',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../routes/platform.js'),'utf8');
 assert.equal((source.match(/router\.get\('\/clans\/:clanId\/memberships'/g)||[]).length,1);
 assert.equal((source.match(/router\.post\('\/clans\/:clanId\/memberships'/g)||[]).length,1);
 assert.match(source,/!user \|\| !user\.googleSubject \|\| user\.authProvider !== 'google'/);
 assert.match(source,/router\.use\(auth\)/);
});


test('first-time workspace users can bootstrap a clan without opening tenant APIs', () => {
    const auth = fs.readFileSync(path.join(__dirname, '../middleware/auth.js'), 'utf8');
    const platform = fs.readFileSync(path.join(__dirname, '../routes/platform.js'), 'utf8');
    const selector = fs.readFileSync(path.join(__dirname, '../public/js/workspace-selector.js'), 'utf8');
    assert.match(auth, /req\.baseUrl === '\/api\/platform'/);
    assert.match(auth, /req\.path === '\/me\/clans'/);
    assert.match(platform, /router\.post\('\/me\/clans'/);
    assert.match(platform, /user\.authProvider !== 'google' \|\| !user\.googleSubject/);
    assert.match(platform, /role: 'clan_owner'/);
    assert.match(platform, /membershipRole: 'clan_owner'/);
    assert.match(selector, /createCard\.hidden=false/);
    assert.match(selector, /Tạo dòng họ và truy cập/);
});

test('super admins enter the web app directly and switch clans from an in-app dropdown', () => {
    const auth = fs.readFileSync(path.join(__dirname, '../routes/auth.js'), 'utf8');
    const callback = fs.readFileSync(path.join(__dirname, '../public/auth/callback.html'), 'utf8');
    const main = fs.readFileSync(path.join(__dirname, '../public/js/main.js'), 'utf8');
    assert.match(auth, /landingPath: isSuperAdmin \? '\/platform\.html' : '\/workspaces\.html'/);
    assert.match(auth, /redirect\.searchParams\.set\('next', state\.next \|\| \(isSuperAdmin \? '\/platform\.html' : '\/workspaces\.html'\)\)/);
    assert.match(callback, /if\(data\.platformRole!=='super_admin'\) localStorage\.removeItem\('activeClanId'\)/);
    assert.match(main, /if \(data\.isSuperAdmin\)/);
    assert.match(main, /activeClans\.find\(clan => String\(clan\._id\) === lastClanId\)/);
    assert.match(main, /select\.id = 'clan-workspace-switcher'/);
    assert.match(main, /select\.setAttribute\('aria-label', 'Chọn dòng họ'\)/);
    assert.match(main, /\/api\/platform\/me\/select-clan/);
    assert.doesNotMatch(main, /window\.location\.replace\('\/workspaces\.html'\)/);
});

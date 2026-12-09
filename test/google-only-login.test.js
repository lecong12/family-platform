const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const loginPage = fs.readFileSync(path.join(root, 'public/login.html'), 'utf8');
const authRoutes = fs.readFileSync(path.join(root, 'routes/auth.js'), 'utf8');
const linkPage = fs.readFileSync(path.join(root, 'public/link-google-account.html'), 'utf8');

test('login page offers Google sign-in only', () => {
    assert.match(loginPage, /id="google-login"/);
    assert.match(loginPage, /Tài khoản Google đã xác minh/);
    assert.doesNotMatch(loginPage, /id="login-form"|id="username"|id="password"|handleLogin\(/);
});

test('legacy password login endpoint is retired with a migration response', () => {
    assert.match(authRoutes, /GOOGLE_LOGIN_REQUIRED/);
    assert.match(authRoutes, /router\.post\('\/login'/);
    assert.match(authRoutes, /status\(410\)/);
});

test('legacy account linking remains available to preserve existing account IDs and memberships', () => {
    assert.match(authRoutes, /router\.post\('\/google\/link-identity'/);
    assert.match(loginPage, /đăng nhập Google bằng email đã sử dụng để liên kết tài khoản/);
    assert.match(linkPage, /link-identity/);
});

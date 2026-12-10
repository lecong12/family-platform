const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('main application keeps its dedicated dashboard scope and progressive UI layer', () => {
  const html = read('public/index.html');
  assert.match(html, /<body class="dashboard-page platform-workspace">/);\n  assert.match(html, /platform-workspace\\.css\\?v=/);\n  assert.match(html, /FAMILY PLATFORM/);
  assert.match(html, /ui-system-v2\.css\?v=/);
});

test('platform and workspace pages use explicit, isolated page scopes', () => {
  const platform = read('public/platform.html');
  const workspaces = read('public/workspaces.html');
  const css = read('public/ui-system-v2.css');
  assert.match(platform, /<body class="platform-page">/);
  assert.match(workspaces, /<body class="workspaces-page">/);
  assert.match(platform, /ui-system-v2\.css\?v=/);
  assert.match(workspaces, /ui-system-v2\.css\?v=/);
  assert.match(css, /body\.platform-page/);
  assert.match(css, /body\.workspaces-page/);
  assert.doesNotMatch(css, /:has\(/);
});

test('shared UI layer preserves mobile layout and reduced-motion support', () => {
  const css = read('public/ui-system-v2.css');
  assert.match(css, /@media\s*\(max-width:\s*640px\)/);
  assert.match(css, /@media\s*\(max-width:\s*960px\)/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /:focus-visible/);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../public/js/family-chart-view.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
test('phả đồ có thao tác thêm con, vợ chồng và anh chị em', () => {
  assert.match(source, /data-family-add/);
  assert.match(source, /setRelation\('fid'/);
  assert.match(source, /setRelation\('mid'/);
  assert.match(source, /setRelation\('pid'/);
  assert.match(html, /family-chart-member-select/);
  assert.match(html, /Thêm anh\/chị\/em/);
});
test('không tự suy đoán quan hệ anh chị em khi thiếu dữ liệu cha mẹ', () => {
  assert.match(source, /kind === 'sibling' && !father && !mother/);
});

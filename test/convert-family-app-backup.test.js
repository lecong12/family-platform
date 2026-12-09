'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');

const script = path.resolve(__dirname, '../scripts/convert-family-app-backup.js');
function checksum(value) {
  const copy = { ...value }; delete copy.checksum;
  return crypto.createHash('sha256').update(JSON.stringify(copy)).digest('hex');
}
function fixture() {
  const names = ['archive_items','clan_book_contents','contributionrequests','mapfeatures',
    'member_audits','member_sequences','member_timeline_milestones','members','posts'];
  const collections = Object.fromEntries(names.map(name => [name, [{ _id: 'record-' + name, id: 1001 }]]));
  const source = { format: 'family-app-backup', version: 1, collections };
  source.checksum = checksum(source);
  return source;
}
function invoke(source, extra = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-migration-'));
  const input = path.join(dir, 'source.json');
  const output = path.join(dir, 'target.json');
  fs.writeFileSync(input, JSON.stringify(source));
  const result = spawnSync(process.execPath, [script, '--input', input, '--output', output,
    '--clan-id', '64b000000000000000000001', '--clan-name', 'Họ Lê Công',
    '--clan-slug', 'ho-le-cong', '--owner-email', 'lecong12@gmail.com', ...extra],
    { encoding: 'utf8' });
  return { result, output: fs.existsSync(output) ? JSON.parse(fs.readFileSync(output, 'utf8')) : null };
}

test('converts source backup into an isolated Họ Lê Công backup without changing member IDs', () => {
  const { result, output } = invoke(fixture());
  assert.equal(result.status, 0, result.stderr);
  assert.equal(output.format, 'family-platform-clan-backup');
  assert.equal(output.clanName, 'Họ Lê Công');
  assert.equal(output.clanSlug, 'ho-le-cong');
  assert.equal(output.collections.members[0].id, 1001);
  assert.equal(output.collections.member_sequences[0].key, 'record-member_sequences');
  assert.match(output.collections.member_sequences[0]._id.value, /^[a-f0-9]{24}$/);
  assert.match(output.collections.clan_book_contents[0]._id.value, /^[a-f0-9]{24}$/);
  assert.equal(output.collections.members[0].clanId.value, '64b000000000000000000001');
  assert.equal(output.checksum, checksum(output));
});

test('rejects any destination other than Họ Lê Công', () => {
  const { result, output } = invoke(fixture(), ['--clan-name', 'Lê Gia']);
  assert.notEqual(result.status, 0);
  assert.equal(output, null);
});

test('rejects a misspelled owner email', () => {
  const { result, output } = invoke(fixture(), ['--owner-email', 'lecong12@gmail.con']);
  assert.notEqual(result.status, 0);
  assert.equal(output, null);
});

test('rejects a tampered source backup', () => {
  const source = fixture(); source.collections.members[0].id = 9999;
  const { result, output } = invoke(source);
  assert.notEqual(result.status, 0);
  assert.equal(output, null);
});

test('rejects unexpected source collections rather than silently discarding data', () => {
  const source = fixture(); source.collections.secret_collection = [];
  source.checksum = checksum(source);
  const { result, output } = invoke(source);
  assert.notEqual(result.status, 0);
  assert.equal(output, null);
});


test('preserves BSON ObjectId, Date and Buffer markers while converting to the canonical clan slug', () => {
  const source = fixture();
  source.collections.members[0]._id = { $familyType: 'ObjectId', value: '64b000000000000000000010' };
  source.collections.members[0].createdAt = { $familyType: 'Date', value: '2026-12-09T12:00:00.000Z' };
  source.collections.members[0].photoData = { $familyType: 'Buffer', value: 'AQID' };
  source.checksum = checksum(source);
  const { result, output } = invoke(source);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(output.collections.members[0]._id, source.collections.members[0]._id);
  assert.deepEqual(output.collections.members[0].createdAt, source.collections.members[0].createdAt);
  assert.deepEqual(output.collections.members[0].photoData, source.collections.members[0].photoData);
  assert.equal(output.clanSlug, 'ho-le-cong');
});

test('accepts the exact canonical ho-le-cong slug and rejects the obsolete le-cong slug', () => {
  const { result, output } = invoke(fixture());
  assert.equal(result.status, 0, result.stderr);
  assert.equal(output.clanSlug, 'ho-le-cong');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-migration-slug-'));
  const input = path.join(dir, 'source.json');
  const target = path.join(dir, 'target.json');
  fs.writeFileSync(input, JSON.stringify(fixture()));
  const rejected = spawnSync(process.execPath, [script, '--input', input, '--output', target,
    '--clan-id', '64b000000000000000000001', '--clan-name', 'Họ Lê Công',
    '--clan-slug', 'ho-le-cong', '--owner-email', 'lecong12@gmail.com'], { encoding: 'utf8' });
  assert.notEqual(rejected.status, 0);
  assert.equal(fs.existsSync(target), false);
});

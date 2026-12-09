#!/usr/bin/env node
'use strict';

// Convert a Family App backup into a clan-scoped Family Platform backup.
// This tool never writes to MongoDB. The resulting file must be inspected
// through the authenticated clan backup endpoint before any restore.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const REQUIRED_COLLECTIONS = [
  'activities', 'archive_items', 'clan_book_contents', 'contributionrequests',
  'mapfeatures', 'member_audits', 'member_sequences', 'member_timeline_milestones',
  'members', 'posts'
];

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[++i];
  }
  return out;
}

function checksum(payload) {
  const copy = { ...payload };
  delete copy.checksum;
  return crypto.createHash('sha256').update(JSON.stringify(copy)).digest('hex');
}

function decode(value) {
  if (Array.isArray(value)) return value.map(decode);
  if (!value || typeof value !== 'object') return value;
  if (['ObjectId', 'Date', 'Buffer'].includes(value.$familyType)) return { ...value };
  const result = {};
  for (const [key, item] of Object.entries(value)) result[key] = decode(item);
  return result;
}

function run() {
  const options = args(process.argv.slice(2));
  if (!options.input || !options.output || !options['clan-id'] ||
      !options['clan-name'] || !options['clan-slug'] ||
      options['owner-email'] !== 'lecong12@gmail.com') {
    throw new Error('Cần --input, --output, --clan-id, --clan-name, --clan-slug và --owner-email lecong12@gmail.com.');
  }
  if (!/^[a-f0-9]{24}$/i.test(options['clan-id'])) throw new Error('clan-id không phải ObjectId hợp lệ.');
  if (options['clan-name'].trim() !== 'Họ Lê Công' || options['clan-slug'] !== 'ho-le-cong') {
    throw new Error('Từ chối: đích nhập bắt buộc phải là Họ Lê Công (slug ho-le-cong), không phải dòng họ khác.');
  }

  const source = JSON.parse(fs.readFileSync(path.resolve(options.input), 'utf8'));
  if (source.format !== 'family-app-backup' || source.version !== 1 || !source.collections) {
    throw new Error('Tệp nguồn không phải bản sao lưu Family App phiên bản 1.');
  }
  if (checksum(source) !== source.checksum) throw new Error('Checksum bản sao lưu nguồn không hợp lệ.');

  const sourceNames = Object.keys(source.collections).sort();
  const expected = [...REQUIRED_COLLECTIONS].sort();
  const missing = expected.filter(name => name !== 'activities' && !sourceNames.includes(name));
  const extra = sourceNames.filter(name => !expected.includes(name));
  if (missing.length || extra.length) {
    throw new Error('Collection không khớp. Thiếu: ' + missing.join(', ') + '; thừa: ' + extra.join(', '));
  }

  const clanId = options['clan-id'].toLowerCase();
  const collections = {};
  const counts = {};
  for (const name of REQUIRED_COLLECTIONS) {
    const rows = source.collections[name] || (name === 'activities' ? [] : null);
    if (!Array.isArray(rows)) throw new Error('Dữ liệu collection không hợp lệ: ' + name);
    collections[name] = rows.map(row => {
      const decoded = decode(row);
      if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
        throw new Error('Bản ghi không hợp lệ trong ' + name);
      }
      const sourceClanId = decoded.clanId?.$familyType === 'ObjectId' ? decoded.clanId.value : decoded.clanId;
      if (sourceClanId && String(sourceClanId).toLowerCase() !== clanId) {
        throw new Error('Nguồn có clanId khác trong ' + name + '; dừng để tránh trộn dữ liệu.');
      }
      decoded.clanId = { $familyType: 'ObjectId', value: clanId };
      // Legacy string _id values are global in MongoDB and would collide across tenants.
      // Preserve sequence identity in key; use fresh ObjectIds for tenant-local documents.
      if (name === 'member_sequences') {
        decoded.key = decoded.key || String(decoded._id);
        decoded._id = { $familyType: 'ObjectId', value: crypto.randomBytes(12).toString('hex') };
      } else if (name === 'clan_book_contents') {
        decoded._id = { $familyType: 'ObjectId', value: crypto.randomBytes(12).toString('hex') };
      }
      return decoded;
    });
    counts[name] = rows.length;
  }

  const output = {
    format: 'family-platform-clan-backup',
    version: 2,
    app: 'Family Platform',
    clanId,
    clanSlug: 'ho-le-cong',
    clanName: 'Họ Lê Công',
    created_at: new Date().toISOString(),
    created_by: 'migration:family-app',
    collections,
    counts,
    external_assets_included: false,
    restore_policy: {
      replaced: REQUIRED_COLLECTIONS.filter(name => name !== 'member_audits'),
      preserved: ['member_audits', 'users', 'backup_records', 'clans', 'clanmemberships']
    }
  };
  output.checksum = checksum(output);
  fs.writeFileSync(path.resolve(options.output), JSON.stringify(output));
  console.log(JSON.stringify({
    mode: 'CONVERT_ONLY_NO_DATABASE_WRITE',
    destination: options['clan-name'],
    ownerEmailGuard: options['owner-email'],
    totalRecords: Object.values(counts).reduce((sum, count) => sum + count, 0),
    counts,
    output: path.resolve(options.output),
    checksum: output.checksum
  }, null, 2));
}

try { run(); } catch (error) {
  console.error('Import conversion refused:', error.message);
  process.exitCode = 1;
}

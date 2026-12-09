#!/usr/bin/env node
'use strict';
// Explicit ownership only. Never infer a legacy record's clan.
// Mapping JSON: { "<collection>": { "<document _id>": "<Clan ObjectId>" } }
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: path.resolve(process.cwd(), '.env') });
const mongoose = require('mongoose');

const collections = [
    'activities', 'members', 'archive_items', 'clan_book_contents',
    'contributionrequests', 'mapfeatures', 'member_sequences',
    'member_timeline_milestones', 'posts', 'member_audits'
];

function parse(argv) {
    const options = { apply: false, verifyEmpty: false, mapping: '', assignAllTo: '' };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--apply') options.apply = true;
        else if (argv[i] === '--verify-empty') options.verifyEmpty = true;
        else if (argv[i] === '--mapping') options.mapping = argv[++i] || '';
        else if (argv[i] === '--assign-all-to') options.assignAllTo = argv[++i] || '';
    }
    return options;
}

async function createTenantIndexes(db) {
    await db.collection('members').createIndex(
        { clanId: 1, id: 1 },
        { unique: true, partialFilterExpression: { clanId: { $type: 'objectId' } }, name: 'clanId_1_id_1' }
    );
    await db.collection('archive_items').createIndex(
        { clanId: 1, short_id: 1 },
        { unique: true, partialFilterExpression: { clanId: { $type: 'objectId' } }, name: 'clanId_1_short_id_1' }
    );
    await db.collection('clan_book_contents').createIndex(
        { clanId: 1 },
        { unique: true, partialFilterExpression: { clanId: { $type: 'objectId' } }, name: 'clanId_1' }
    );
    await db.collection('member_sequences').createIndex(
        { clanId: 1, key: 1 },
        { unique: true, partialFilterExpression: { clanId: { $type: 'objectId' } }, name: 'clanId_1_key_1' }
    );
    await db.collection('activities').createIndex({ clanId: 1, created_at: -1 }, { name: 'clanId_1_created_at_-1' });
    await db.collection('contributionrequests').createIndex(
        { clanId: 1, status: 1, created_at: -1 }, { name: 'clanId_1_status_1_created_at_-1' }
    );
    await db.collection('mapfeatures').createIndex(
        { clanId: 1, layer: 1, province: 1 }, { name: 'clanId_1_layer_1_province_1' }
    );
    await db.collection('member_timeline_milestones').createIndex(
        { clanId: 1, member_id: 1, year: 1, sort_order: 1 },
        { name: 'clanId_1_member_id_1_year_1_sort_order_1' }
    );
    await db.collection('posts').createIndex(
        { clanId: 1, is_pinned: -1, created_at: -1 },
        { name: 'clanId_1_is_pinned_-1_created_at_-1' }
    );
    await db.collection('member_audits').createIndex(
        { clanId: 1, created_at: -1, _id: -1 },
        { name: 'clanId_1_created_at_-1__id_-1' }
    );
}

async function verifyEmptyDatabase(db) {
    const counts = await Promise.all(collections.map(async name => ({
        collection: name,
        count: await db.collection(name).countDocuments({})
    })));
    console.log(JSON.stringify({ mode: 'verify-empty', collections: counts }, null, 2));
    const populated = counts.filter(item => item.count > 0);
    if (populated.length) {
        throw new Error('CSDL không trống; không tạo chỉ mục theo chế độ --verify-empty. Hãy dùng quy trình migration có manifest.');
    }
    await createTenantIndexes(db);
    console.log('EMPTY_DATABASE_VERIFIED: mọi collection nghiệp vụ đều trống; đã tạo và xác nhận các chỉ mục tenant.');
}

async function migrateExistingData(db, options) {
    if (!options.mapping && !options.assignAllTo) {
        throw new Error('Cần --mapping <file.json> hoặc --assign-all-to <Clan ObjectId>. Mặc định chỉ kiểm tra; thêm --apply để ghi dữ liệu.');
    }
    if (options.assignAllTo && !mongoose.isValidObjectId(options.assignAllTo)) {
        throw new Error('--assign-all-to phải là Clan ObjectId hợp lệ.');
    }
    const map = options.mapping ? JSON.parse(fs.readFileSync(path.resolve(options.mapping), 'utf8')) : {};
    const plans = [];
    let failed = false;
    if (options.assignAllTo && !await db.collection('clans').findOne({ _id: new mongoose.Types.ObjectId(options.assignAllTo) })) {
        throw new Error('Không tìm thấy dòng họ được chỉ định trong --assign-all-to.');
    }

    for (const name of collections) {
        const docs = await db.collection(name).find({}, { projection: { _id: 1, clanId: 1, id: 1, short_id: 1 } }).toArray();
        const assigned = [], missing = [], invalid = [];
        for (const doc of docs) {
            if (doc.clanId && doc.clanId._bsontype === 'ObjectId') {
                assigned.push({ id: doc._id, clanId: String(doc.clanId), existing: true });
                continue;
            }
            if (doc.clanId != null) { invalid.push(String(doc._id)); continue; }
            const target = map[name]?.[String(doc._id)] || options.assignAllTo;
            if (!target) { missing.push(String(doc._id)); continue; }
            if (!mongoose.isValidObjectId(target)) { invalid.push(String(doc._id)); continue; }
            assigned.push({ id: doc._id, clanId: String(target), existing: false });
        }
        const ids = [...new Set(assigned.map(row => row.clanId))].map(id => new mongoose.Types.ObjectId(id));
        const knownRows = await db.collection('clans').find({ _id: { $in: ids } }, { projection: { _id: 1 } }).toArray();
        const known = new Set(knownRows.map(row => String(row._id)));
        const unknown = [...new Set(assigned.map(row => row.clanId).filter(id => !known.has(id)))];
        const field = name === 'members' ? 'id' : name === 'archive_items' ? 'short_id' : null;
        const seen = new Set(), collisions = [];
        if (field) for (const row of assigned) {
            const doc = docs.find(item => String(item._id) === String(row.id));
            const key = row.clanId + ':' + String(doc?.[field] ?? '');
            if (seen.has(key)) collisions.push(key); else seen.add(key);
        }
        if (missing.length || invalid.length || unknown.length || collisions.length) failed = true;
        plans.push({ name, assigned });
        console.log(JSON.stringify({ collection: name, total: docs.length, assigned: assigned.length, missing, invalid, unknownClans: unknown, collisions }));
    }
    if (failed) throw new Error('Có bản ghi chưa rõ chủ sở hữu hoặc xung đột mã. Không thay đổi dữ liệu.');
    if (!options.apply) {
        console.log('DRY RUN: dữ liệu chưa thay đổi. Muốn thực hiện, kiểm tra báo cáo rồi chạy lại với --apply.');
        return;
    }

    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            for (const plan of plans) for (const row of plan.assigned) {
                if (plan.name === 'member_sequences' && typeof row.id === 'string') {
                    const legacy = await db.collection(plan.name).findOne({ _id: row.id }, { session });
                    if (legacy) {
                        await db.collection(plan.name).deleteOne({ _id: row.id }, { session });
                        delete legacy._id; legacy.key = row.id; legacy._id = new mongoose.Types.ObjectId();
                        legacy.clanId = new mongoose.Types.ObjectId(row.clanId);
                        await db.collection(plan.name).insertOne(legacy, { session });
                    }
                } else if (plan.name === 'clan_book_contents' && row.id === 'main') {
                    const legacy = await db.collection(plan.name).findOne({ _id: 'main' }, { session });
                    if (legacy) {
                        await db.collection(plan.name).deleteOne({ _id: 'main' }, { session });
                        delete legacy._id; legacy._id = new mongoose.Types.ObjectId();
                        legacy.clanId = new mongoose.Types.ObjectId(row.clanId);
                        await db.collection(plan.name).insertOne(legacy, { session });
                    }
                } else if (!row.existing) {
                    await db.collection(plan.name).updateOne(
                        { _id: row.id, $or: [{ clanId: { $exists: false } }, { clanId: null }] },
                        { $set: { clanId: new mongoose.Types.ObjectId(row.clanId) } },
                        { session }
                    );
                }
            }
        });
    } finally {
        await session.endSession();
    }
    await createTenantIndexes(db);
    const members = db.collection('members');
    if ((await members.indexes()).some(index => index.name === 'id_1')) await members.dropIndex('id_1');
    const archives = db.collection('archive_items');
    if ((await archives.indexes()).some(index => index.name === 'short_id_1')) await archives.dropIndex('short_id_1');
    const sequenceIndexes = await db.collection('member_sequences').indexes();
    if (sequenceIndexes.some(index => index.name === 'clanId_1__id_1')) await db.collection('member_sequences').dropIndex('clanId_1__id_1');
    console.log('Đã gắn clanId theo manifest và tạo chỉ mục phân vùng cho các collection nghiệp vụ.');
}

async function main() {
    const options = parse(process.argv.slice(2));
    if (!process.env.MONGO_URI) throw new Error('Thiếu MONGO_URI.');
    if (options.verifyEmpty && (options.mapping || options.assignAllTo || options.apply)) {
        throw new Error('--verify-empty không dùng chung với --mapping, --assign-all-to hoặc --apply.');
    }
    await mongoose.connect(process.env.MONGO_URI);
    try {
        const db = mongoose.connection.db;
        if (options.verifyEmpty) await verifyEmptyDatabase(db);
        else await migrateExistingData(db, options);
    } finally {
        await mongoose.disconnect();
    }
}

main().catch(error => {
    console.error('Tenant migration failed:', error.message);
    process.exitCode = 1;
});

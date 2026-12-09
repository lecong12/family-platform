const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const { requireClanRole } = require('../middleware/clan-context');

const router = express.Router();
const tenantModels = [
    require('../models/Activity'),
    require('../models/Member'),
    require('../models/ArchiveItem'),
    require('../models/ClanBookContent'),
    require('../models/ContributionRequest'),
    require('../models/MapFeature'),
    require('../models/MemberSequence'),
    require('../models/MemberTimeline'),
    require('../models/Post'),
    require('../models/MemberAudit')
];

const BackupRecordSchema = new mongoose.Schema({
    clanId: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', required: true, index: true },
    checksum: { type: String, required: true },
    file_size: { type: Number, required: true },
    collection_counts: { type: mongoose.Schema.Types.Mixed, default: {} },
    created_by: String,
    created_by_name: String,
    created_at: { type: Date, default: Date.now },
    action: { type: String, enum: ['backup', 'restore'], required: true }
}, { collection: 'backup_records', versionKey: false });
BackupRecordSchema.index({ clanId: 1, created_at: -1 });
const BackupRecord = mongoose.models.BackupRecord || mongoose.model('BackupRecord', BackupRecordSchema);

const byCollection = new Map(tenantModels.map(model => [model.collection.collectionName, model]));
const collectionNames = [...byCollection.keys()].sort();
// Keep backup/restore disabled until every API path and legacy record has passed tenant-isolation migration.
// Adding clanId to schemas alone does not make the application tenant-safe.
const tenantDataAccessReady = process.env.TENANT_DATA_ACCESS_READY === 'true';
const modelsMissingClanId = tenantModels
    .filter(model => !model.schema.path('clanId'))
    .map(model => model.modelName);

const restoreNames = collectionNames.filter(name => name !== 'member_audits');
const preservedNames = ['member_audits', 'users', 'backup_records', 'clans', 'clanmemberships'];

function encode(value) {
    if (value == null) return value;
    if (value instanceof Date) return { $familyType: 'Date', value: value.toISOString() };
    if (Buffer.isBuffer(value)) return { $familyType: 'Buffer', value: value.toString('base64') };
    if (value._bsontype === 'ObjectId' && value.toHexString) return { $familyType: 'ObjectId', value: value.toHexString() };
    if (Array.isArray(value)) return value.map(encode);
    if (typeof value === 'object') {
        const output = {};
        for (const [key, item] of Object.entries(value)) output[key] = encode(item);
        return output;
    }
    return value;
}

function decode(value) {
    if (value == null || typeof value !== 'object') return value;
    if (value.$familyType === 'Date' && typeof value.value === 'string') {
        const date = new Date(value.value);
        if (!Number.isFinite(date.getTime())) throw new Error('Ngày trong bản sao lưu không hợp lệ.');
        return date;
    }
    if (value.$familyType === 'ObjectId') {
        if (!mongoose.isValidObjectId(value.value)) throw new Error('ObjectId trong bản sao lưu không hợp lệ.');
        return new mongoose.Types.ObjectId(value.value);
    }
    if (value.$familyType === 'Buffer') {
        if (typeof value.value !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.value)) {
            throw new Error('Dữ liệu nhị phân trong bản sao lưu không hợp lệ.');
        }
        return Buffer.from(value.value, 'base64');
    }
    if (Array.isArray(value)) return value.map(decode);
    const output = {};
    for (const [key, item] of Object.entries(value)) output[key] = decode(item);
    return output;
}

function checksum(payload) {
    const copy = { ...payload };
    delete copy.checksum;
    return crypto.createHash('sha256').update(JSON.stringify(copy)).digest('hex');
}

function readEncodedObjectId(value) {
    if (value && typeof value === 'object' && value.$familyType === 'ObjectId') return value.value;
    if (value && typeof value === 'object' && value._bsontype === 'ObjectId' && typeof value.toHexString === 'function') return value.toHexString();
    return value;
}

function validateBackup(backup, activeClanId) {
    if (!backup || backup.format !== 'family-platform-clan-backup' || backup.version !== 2) {
        return { ok: false, status: 400, message: 'Tệp không đúng định dạng sao lưu dòng họ phiên bản 2. Bản sao lưu toàn hệ thống hoặc phiên bản cũ không được phép phục hồi tại đây.' };
    }
    if (!mongoose.isValidObjectId(backup.clanId) || String(backup.clanId) !== String(activeClanId)) {
        return { ok: false, status: 403, message: 'Bản sao lưu thuộc dòng họ khác. Đã từ chối phục hồi.' };
    }
    if (!backup.collections || typeof backup.collections !== 'object' || Array.isArray(backup.collections)) {
        return { ok: false, status: 400, message: 'Cấu trúc dữ liệu trong tệp không hợp lệ.' };
    }
    if (checksum(backup) !== backup.checksum) {
        return { ok: false, status: 400, message: 'Checksum không khớp. Tệp đã bị thay đổi hoặc hỏng.' };
    }
    const keys = Object.keys(backup.collections).sort();
    if (JSON.stringify(keys) !== JSON.stringify(collectionNames)) {
        return { ok: false, status: 400, message: 'Danh sách collection không đúng với phiên bản hệ thống hiện tại.' };
    }
    for (const name of collectionNames) {
        const rows = backup.collections[name];
        if (!Array.isArray(rows)) return { ok: false, status: 400, message: 'Dữ liệu collection không hợp lệ: ' + name };
        for (const row of rows) {
            if (!row || typeof row !== 'object' || Array.isArray(row) ||
                String(readEncodedObjectId(row.clanId) || '') !== String(activeClanId)) {
                return { ok: false, status: 400, message: 'Phát hiện bản ghi thiếu hoặc sai clanId trong collection ' + name + '. Không thể phục hồi an toàn.' };
            }
        }
    }
    const total = collectionNames.reduce((sum, name) => sum + backup.collections[name].length, 0);
    if (total > 250000) return { ok: false, status: 413, message: 'Bản sao lưu vượt quá giới hạn 250.000 bản ghi.' };
    return { ok: true, total };
}

async function buildBackup(req) {
    const clanId = req.clan._id;
    const collections = {};
    const counts = {};
    for (const name of collectionNames) {
        const collection = mongoose.connection.db.collection(name);
        const unassignedCount = await collection.countDocuments({ $or: [{ clanId: { $exists: false } }, { clanId: null }] });
        if (unassignedCount > 0) {
            const error = new Error('Collection ' + name + ' còn ' + unassignedCount + ' bản ghi chưa gắn dòng họ. Không tạo bản sao lưu thiếu dữ liệu; cần phân loại/gắn clanId trước.');
            error.status = 409;
            throw error;
        }
        const rows = await collection.find({ clanId }).toArray();
        collections[name] = rows.map(encode);
        counts[name] = rows.length;
    }
    const payload = {
        format: 'family-platform-clan-backup',
        version: 2,
        app: 'Family Platform',
        clanId: String(clanId),
        clanSlug: req.clan.slug,
        clanName: req.clan.name,
        created_at: new Date().toISOString(),
        created_by: String(req.user.username || req.user.id || 'Không rõ'),
        collections,
        counts,
        external_assets_included: false,
        restore_policy: {
            replaced: restoreNames,
            preserved: preservedNames
        }
    };
    payload.checksum = checksum(payload);
    return payload;
}

router.use(auth.tenantAuth, requireClanRole('clan_owner'));
router.use((req, res, next) => {
    if (!tenantDataAccessReady || modelsMissingClanId.length) {
        return res.status(503).json({
            success: false,
            code: 'TENANT_BACKUP_NOT_READY',
            message: 'Chức năng sao lưu/phục hồi đang tạm khóa đến khi hoàn tất cách ly dữ liệu ở toàn bộ API và dữ liệu cũ. Không có dữ liệu nào bị thay đổi.',
            blocked_models: modelsMissingClanId,
            tenant_data_access_ready: tenantDataAccessReady
        });
    }
    return next();
});

router.get('/stats', async (req, res) => {
    try {
        const clanId = req.clan._id;
        const [memberLogs, backups, restores, latest] = await Promise.all([
            mongoose.connection.db.collection('member_audits').countDocuments({ clanId }),
            BackupRecord.countDocuments({ clanId, action: 'backup' }),
            BackupRecord.countDocuments({ clanId, action: 'restore' }),
            BackupRecord.findOne({ clanId, action: 'backup' }).sort({ created_at: -1 }).lean()
        ]);
        res.set('Cache-Control', 'no-store');
        return res.json({
            success: true,
            stats: {
                total_changes: memberLogs,
                restores,
                backups,
                latest_backup_at: latest?.created_at || null,
                latest_backup_size: latest?.file_size || 0
            }
        });
    } catch (error) {
        console.error('Backup stats failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể tải thống kê sao lưu của dòng họ.' });
    }
});

router.post('/create', async (req, res) => {
    try {
        const backup = await buildBackup(req);
        const body = JSON.stringify(backup);
        const size = Buffer.byteLength(body);
        if (size > 45 * 1024 * 1024) {
            return res.status(413).json({ success: false, message: 'Bản sao lưu vượt quá 45 MB.' });
        }
        await BackupRecord.create({
            clanId: req.clan._id,
            checksum: backup.checksum,
            file_size: size,
            collection_counts: backup.counts,
            created_by: String(req.user.id || ''),
            created_by_name: String(req.user.username || 'Không rõ'),
            action: 'backup'
        });
        res.set({
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="family-platform-' + req.clan.slug + '-backup-' + new Date().toISOString().slice(0, 10) + '.json"',
            'Cache-Control': 'no-store, no-cache, must-revalidate'
        });
        return res.send(body);
    } catch (error) {
        console.error('Clan backup failed:', error);
        return res.status(error.status || 500).json({ success: false, message: error.status === 409 ? error.message : 'Không thể tạo bản sao lưu cho dòng họ này.' });
    }
});

router.post('/inspect', (req, res) => {
    const result = validateBackup(req.body?.backup, req.clan._id);
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
    return res.json({
        success: true,
        clan: { id: String(req.clan._id), name: req.clan.name, slug: req.clan.slug },
        total_records: result.total,
        counts: Object.fromEntries(collectionNames.map(name => [name, req.body.backup.collections[name].length])),
        replaced_collections: restoreNames,
        preserved_collections: preservedNames
    });
});

router.post('/restore', async (req, res) => {
    const backup = req.body?.backup;
    const validation = validateBackup(backup, req.clan._id);
    if (!validation.ok) return res.status(validation.status).json({ success: false, message: validation.message });
    if (req.body?.confirmation !== 'PHUC HOI DU LIEU') {
        return res.status(400).json({ success: false, message: 'Cần xác nhận chính xác cụm từ PHUC HOI DU LIEU.' });
    }

    let decodedCollections;
    try {
        decodedCollections = Object.fromEntries(collectionNames.map(name => [
            name,
            backup.collections[name].map(decode)
        ]));
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message || 'Dữ liệu trong tệp không hợp lệ.' });
    }

    const session = await mongoose.startSession();
    const counts = {};
    try {
        await session.withTransaction(async () => {
            for (const name of restoreNames) {
                const collection = mongoose.connection.db.collection(name);
                const rows = decodedCollections[name];
                await collection.deleteMany({ clanId: req.clan._id }, { session });
                if (rows.length) await collection.insertMany(rows, { session, ordered: true });
                counts[name] = rows.length;
            }
            // Import historical audit records by appending; never erase existing target-clan audit history.
            const auditRows = decodedCollections.member_audits;
            if (auditRows.length) {
                await mongoose.connection.db.collection('member_audits').insertMany(auditRows, { session, ordered: true });
            }
            counts.member_audits = auditRows.length;
        });

        await BackupRecord.create([{
            clanId: req.clan._id,
            checksum: backup.checksum,
            file_size: Buffer.byteLength(JSON.stringify(backup)),
            collection_counts: counts,
            created_by: String(req.user.id || ''),
            created_by_name: String(req.user.username || 'Không rõ'),
            action: 'restore'
        }], { session });
        return res.json({
            success: true,
            message: 'Đã phục hồi dữ liệu riêng của dòng họ; nhật ký kiểm toán nguồn được bổ sung, nhật ký đích hiện có được giữ nguyên.',
            clan: { id: String(req.clan._id), name: req.clan.name },
            restored_counts: counts
        });
    } catch (error) {
        console.error('Clan restore failed:', error);
        return res.status(500).json({
            success: false,
            message: 'Phục hồi thất bại; giao dịch đã được hủy. Không có dữ liệu ngoài dòng họ được chọn bị tác động.'
        });
    } finally {
        await session.endSession();
    }
});

router._test = { validateBackup, checksum, encode, decode, collectionNames, restoreNames, modelsMissingClanId, readEncodedObjectId, tenantDataAccessReady };
module.exports = router;

const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const Member = require('../models/Member');
const MemberAudit = require('../models/MemberAudit');
const Activity = require('../models/Activity');
const User = require('../models/User');
const { getActorDisplayName } = require('../utils/member-audit');
const auth = require('../middleware/auth');
const tenantAuth = auth.tenantAuth;

const adminOnly = (req, res, next) => {
    if (req.user && (req.user.role === 'admin' || req.user.role === 'owner')) return next();
    return res.status(403).json({ success: false, message: 'Bạn không có quyền xem hoặc khôi phục nhật ký thay đổi.' });
};

const { sameMemberData } = require('../utils/member-audit-compare');

const validRelationId = value => {
    const text = value == null ? '' : String(value).trim();
    return text && text !== '0' && !['null', 'undefined'].includes(text.toLowerCase()) ? text : '';
};

router.get('/', tenantAuth, adminOnly, async (req, res) => {
    try {
        const pageSize = Math.min(100, Math.max(10, Number.parseInt(req.query.limit, 10) || 30));
        const filter = {};
        if (req.query.member_id) filter['snapshots.member_id'] = String(req.query.member_id).trim();
        if (req.query.actor_id) filter.actor_id = String(req.query.actor_id).trim();
        if (req.query.actor) {
            const actorText = String(req.query.actor).trim().slice(0, 80);
            const regexMeta = String.fromCharCode(92) + '^$.*+?()[]{}|';
            const escapedActor = Array.from(actorText)
                .map(character => regexMeta.includes(character) ? String.fromCharCode(92) + character : character)
                .join('');
            filter.actor_name = new RegExp(escapedActor, 'i');
        }
        if (['create', 'update', 'delete', 'restore'].includes(req.query.action_type)) {
            filter.action_type = req.query.action_type;
        }
        if (req.query.from || req.query.to) {
            filter.created_at = {};
            if (req.query.from) {
                const from = new Date(req.query.from);
                if (!Number.isFinite(from.getTime())) return res.status(400).json({ success: false, message: 'Ngày bắt đầu không hợp lệ.' });
                filter.created_at.$gte = from;
            }
            if (req.query.to) {
                const to = new Date(req.query.to);
                if (!Number.isFinite(to.getTime())) return res.status(400).json({ success: false, message: 'Ngày kết thúc không hợp lệ.' });
                to.setHours(23, 59, 59, 999);
                filter.created_at.$lte = to;
            }
        }
        if (req.query.before || req.query.beforeId) {
            const before = new Date(req.query.before);
            if (!Number.isFinite(before.getTime()) || !mongoose.isValidObjectId(req.query.beforeId)) {
                return res.status(400).json({ success: false, message: 'Mốc phân trang không hợp lệ.' });
            }
            const cursor = { $or: [
                { created_at: { $lt: before } },
                { created_at: before, _id: { $lt: new mongoose.Types.ObjectId(req.query.beforeId) } }
            ] };
            Object.assign(filter, cursor);
        }

        const rows = await MemberAudit.find(filter)
            .select('-snapshots')
            .sort({ created_at: -1, _id: -1 })
            .limit(pageSize + 1)
            .lean();
        const hasMore = rows.length > pageSize;
        if (hasMore) rows.pop();

        // Resolve historical audit entries that stored generated Google usernames.
        const opaqueActorIds = [...new Set(rows
            .filter(row => /^google_[a-f0-9]{8,}$/i.test(String(row.actor_name || '')) && mongoose.isValidObjectId(row.actor_id))
            .map(row => String(row.actor_id)))];
        if (opaqueActorIds.length) {
            const users = await User.find({ _id: { $in: opaqueActorIds } }).select('_id username displayName email').lean();
            const usersById = new Map(users.map(user => [String(user._id), user]));
            rows.forEach(row => {
                if (!/^google_[a-f0-9]{8,}$/i.test(String(row.actor_name || ''))) return;
                const user = usersById.get(String(row.actor_id));
                row.actor_name = user ? getActorDisplayName(user) : 'Tài khoản Google (chưa xác định được tên)';
            });
        }
        const last = rows[rows.length - 1];
        res.json({
            success: true,
            logs: rows,
            hasMore,
            nextCursor: hasMore && last ? { before: last.created_at, beforeId: last._id } : null
        });
    } catch (error) {
        console.error('Lỗi tải nhật ký thay đổi thành viên:', error);
        res.status(500).json({ success: false, message: 'Không thể tải nhật ký thay đổi.' });
    }
});

router.get('/:id', tenantAuth, adminOnly, async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(400).json({ success: false, message: 'Mã nhật ký không hợp lệ.' });
    }
    try {
        const log = await MemberAudit.findById(req.params.id).lean();
        if (!log) return res.status(404).json({ success: false, message: 'Không tìm thấy nhật ký.' });
        res.json({ success: true, log });
    } catch (error) {
        console.error('Lỗi tải chi tiết nhật ký:', error);
        res.status(500).json({ success: false, message: 'Không thể tải chi tiết nhật ký.' });
    }
});

router.post('/:id/restore', tenantAuth, adminOnly, async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(400).json({ success: false, message: 'Mã nhật ký không hợp lệ.' });
    }

    const session = await mongoose.startSession();
    try {
        let response;
        await session.withTransaction(async () => {
            const audit = await MemberAudit.findById(req.params.id).session(session);
            if (!audit) {
                const error = new Error('Không tìm thấy nhật ký cần khôi phục.');
                error.status = 404;
                throw error;
            }
            if (audit.action_type === 'restore' || audit.restored_at) {
                const error = new Error('Nhật ký này đã được khôi phục hoặc không phải thao tác có thể hoàn tác.');
                error.status = 409;
                throw error;
            }

            const snapshots = audit.snapshots || [];
            const ids = snapshots.map(item => String(item.member_id));
            const currentRows = await Member.find({ id: { $in: ids } }).session(session).lean();
            const currentById = new Map(currentRows.map(row => [String(row.id), row]));

            for (const snapshot of snapshots) {
                const current = currentById.get(String(snapshot.member_id)) || null;
                if (!sameMemberData(current, snapshot.after || null)) {
                    const error = new Error(`Hồ sơ ID ${snapshot.member_id} đã thay đổi sau thời điểm ghi nhật ký. Không thể khôi phục an toàn.`);
                    error.status = 409;
                    throw error;
                }
            }

            const beforeById = new Map(snapshots.map(item => [String(item.member_id), item.before || null]));
            for (const snapshot of snapshots) {
                if (!snapshot.before) {
                    const dependent = await Member.findOne({
                        id: { $nin: ids },
                        $or: [
                            { fid: String(snapshot.member_id) },
                            { mid: String(snapshot.member_id) },
                            { pid: String(snapshot.member_id) }
                        ]
                    }).select('id full_name').session(session).lean();
                    if (dependent) {
                        const error = new Error(`Không thể hoàn tác việc thêm ID ${snapshot.member_id}: thành viên ${dependent.full_name} (ID ${dependent.id}) đang liên kết với hồ sơ này.`);
                        error.status = 409;
                        throw error;
                    }
                }
            }

            // Kiểm tra quan hệ với TOÀN BỘ thành viên hiện có, không chỉ các
            // thành viên nằm trong snapshots của nhật ký đang khôi phục.
            const previousRows = snapshots.map(item => item.before).filter(Boolean);
            const relationIds = [...new Set(previousRows.flatMap(previous =>
                ['fid', 'mid', 'pid'].map(field => validRelationId(previous[field])).filter(Boolean)
            ))];
            const relatedRows = relationIds.length
                ? await Member.find({ id: { $in: relationIds } }).select('id').session(session).lean()
                : [];
            const existingIds = new Set([
                ...currentRows.map(row => String(row.id)),
                ...relatedRows.map(row => String(row.id))
            ]);
            const idsToExist = new Set([
                ...existingIds,
                ...ids.filter(id => beforeById.get(id))
            ]);
            ids.filter(id => !beforeById.get(id)).forEach(id => idsToExist.delete(id));

            for (const snapshot of snapshots) {
                const previous = snapshot.before;
                if (!previous) continue;
                for (const field of ['fid', 'mid', 'pid']) {
                    const relationId = validRelationId(previous[field]);
                    if (relationId && !idsToExist.has(relationId)) {
                        const error = new Error(`Không thể khôi phục ID ${snapshot.member_id}: không tìm thấy thành viên liên kết ${relationId} ở trường ${field} trong dữ liệu hiện tại.`);
                        error.status = 409;
                        throw error;
                    }
                }
                if ([previous.fid, previous.mid, previous.pid].some(value => validRelationId(value) === String(previous.id))) {
                    const error = new Error(`Dữ liệu lịch sử của ID ${snapshot.member_id} có quan hệ tự tham chiếu. Đã dừng khôi phục.`);
                    error.status = 409;
                    throw error;
                }
            }

            for (const snapshot of snapshots) {
                const id = String(snapshot.member_id);
                const previous = snapshot.before;
                if (!previous) {
                    await Member.deleteOne({ id }).session(session);
                } else if (currentById.has(id)) {
                    await Member.replaceOne({ id }, previous, { session, runValidators: true });
                } else {
                    await Member.create([{ ...previous }], { session });
                }
            }

            const restoredRows = await Member.find({ id: { $in: ids } }).session(session).lean();
            const restoredById = new Map(restoredRows.map(row => [String(row.id), row]));
            const restoreSnapshots = snapshots.map(snapshot => ({
                member_id: String(snapshot.member_id),
                before: currentById.get(String(snapshot.member_id)) || null,
                after: restoredById.get(String(snapshot.member_id)) || null
            }));
            const actor = req.user || {};
            const restoreLog = await MemberAudit.create([{
                action_type: 'restore',
                target_member_id: audit.target_member_id,
                target_member_name: audit.target_member_name,
                summary: `Khôi phục dữ liệu từ nhật ký ${audit._id}`,
                actor_id: String(actor.id || ''),
                actor_name: getActorDisplayName(actor),
                actor_role: String(actor.role || 'viewer'),
                snapshots: restoreSnapshots,
                restored_from: audit._id
            }], { session });

            audit.restored_at = new Date();
            audit.restored_by = getActorDisplayName(actor);
            await audit.save({ session });
            await Activity.create([{
                actor_name: String(actor.username || 'Không rõ'),
                actor_role: String(actor.role || 'viewer'),
                action_type: 'update',
                description: getActorDisplayName(actor) + ' đã khôi phục hồ sơ thành viên ID ' + audit.target_member_id + ' và các quan hệ liên quan.'
            }], { session });
            response = { success: true, message: 'Đã khôi phục dữ liệu và các quan hệ liên quan.', restore_log_id: restoreLog[0]._id };
        });

        res.json(response);
    } catch (error) {
        console.error('Lỗi khôi phục dữ liệu thành viên:', error);
        res.status(error.status || 500).json({
            success: false,
            message: error.status ? error.message : 'Không thể khôi phục dữ liệu. Giao dịch đã được hủy.'
        });
    } finally {
        await session.endSession();
    }
});

module.exports = router;

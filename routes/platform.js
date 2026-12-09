const express = require('express');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const Clan = require('../models/Clan');
const ClanMembership = require('../models/ClanMembership');
const User = require('../models/User');
const { normalizeEmail, isValidEmail } = require('../utils/google-oauth-state');

const router = express.Router();
router.use(auth);

const isSuperAdmin = (req, res, next) => {
    if (req.user?.platformRole === 'super_admin') return next();
    return res.status(403).json({ success: false, message: 'Chỉ Super Admin mới được quản trị nền tảng.' });
};
const isClanManager = async (req, res, next) => {
    try {
        if (req.user?.platformRole === 'super_admin') return next();
        const membership = await ClanMembership.findOne({
            clanId: req.params.clanId,
            userId: req.user.id,
            status: 'active',
            role: 'clan_owner'
        });
        if (!membership) return res.status(403).json({ success: false, message: 'Chỉ Chủ dòng họ mới được quản lý thành viên.' });
        req.clanMembership = membership;
        return next();
    } catch (error) {
        console.error('Check clan manager failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể xác minh quyền quản lý dòng họ.' });
    }
};

const slugify = value => String(value || '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
    .replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

router.get('/me/clans', async (req, res) => {
    try {
        if (req.user.platformRole === 'super_admin') {
            const clans = await Clan.find({}).sort({ createdAt: -1 }).lean();
            return res.json({ success: true, isSuperAdmin: true, clans });
        }

        const user = await User.findById(req.user.id).lean();
        const memberships = await ClanMembership.find({ userId: req.user.id, status: 'active' })
            .populate({ path: 'clanId', match: { status: 'active' } }).lean();
        const activeClans = memberships.filter(item => item.clanId);

        // Legacy accounts are not silently assigned to every new tenant.
        // They retain the old account login, but tenant entry is determined
        // from an explicit membership record.
        return res.json({
            success: true,
            isSuperAdmin: false,
            legacyAccess: Boolean(user?.accessApproved),
            clans: activeClans.map(item => ({
                ...item.clanId,
                membershipRole: item.role,
                inputBranch: item.inputBranch || null
            }))
        });
    } catch (error) {
        console.error('List accessible clans failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể tải danh sách dòng họ.' });
    }
});

router.post('/me/select-clan', async (req, res) => {
    try {
        const clanId = String(req.body?.clanId || '');
        if (!mongoose.isValidObjectId(clanId)) {
            return res.status(400).json({ success: false, message: 'Mã dòng họ không hợp lệ.' });
        }
        const clan = await Clan.findOne({ _id: clanId, status: 'active' }).lean();
        if (!clan) return res.status(404).json({ success: false, message: 'Dòng họ không tồn tại hoặc đang bị khóa.' });

        let membership = null;
        if (req.user.platformRole !== 'super_admin') {
            membership = await ClanMembership.findOne({
                clanId: clan._id,
                userId: req.user.id,
                status: 'active'
            }).lean();
            if (!membership) {
                return res.status(403).json({ success: false, message: 'Email của bạn chưa được cấp quyền vào dòng họ này.' });
            }
        }
        const user = await User.findById(req.user.id);
        if (!user) return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại.' });

        const permissions = require('../utils/permissions').getPermissions(user);
        const isSuperAdmin = user.platformRole === 'super_admin';
        const legacyPermissions = require('../utils/permissions').getPermissions(user);
        const role = isSuperAdmin ? 'owner' : (
            membership.role === 'clan_owner' ? 'owner' :
            membership.role === 'editor' ? 'admin' :
            membership.role === 'viewer' ? legacyPermissions.role : 'viewer'
        );
        const inputBranch = isSuperAdmin ? null : (membership.inputBranch || null);
        const token = require('jsonwebtoken').sign({
            id: String(user._id),
            username: user.username,
            email: user.email || '',
            platformRole: user.platformRole || 'user',
            clanId: String(clan._id),
            role,
            inputBranch,
            membershipRole: isSuperAdmin ? 'platform_admin' : membership.role
        }, require('../utils/jwt-secret'), { expiresIn: '2h' });

        return res.json({
            success: true,
            token,
            clan: { id: String(clan._id), name: clan.name, slug: clan.slug },
            role,
            membershipRole: isSuperAdmin ? 'platform_admin' : membership.role,
            inputBranch
        });
    } catch (error) {
        console.error('Select clan failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể mở không gian dòng họ.' });
    }
});

router.post('/clans/:clanId/memberships', isClanManager, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.clanId)) return res.status(400).json({ success: false, message: 'Mã dòng họ không hợp lệ.' });
        const email = normalizeEmail(req.body?.email);
        const role = req.body?.role || 'viewer';
        const inputBranch = req.body?.inputBranch ? String(req.body.inputBranch) : null;
        if (!isValidEmail(email)) return res.status(400).json({ success: false, message: 'Vui lòng nhập Google email hợp lệ.' });
        if (!['clan_owner', 'editor', 'viewer'].includes(role) || (inputBranch && !['1', '2', '3', '4'].includes(inputBranch))) {
            return res.status(400).json({ success: false, message: 'Vai trò hoặc quyền chi không hợp lệ.' });
        }
        const clan = await Clan.findOne({ _id: req.params.clanId, status: 'active' });
        if (!clan) return res.status(404).json({ success: false, message: 'Không tìm thấy dòng họ hoặc dòng họ không hoạt động.' });
        const user = await User.findOne({ email }).select('_id username email displayName googleSubject authProvider');
        if (!user || !user.googleSubject || user.authProvider !== 'google') return res.status(404).json({
            success: false,
            code: 'GOOGLE_ACCOUNT_NOT_FOUND',
            message: 'Email này chưa xác thực Google hoặc chưa liên kết với tài khoản cũ. Hãy yêu cầu người đó đăng nhập Google trước.'
        });

        const membership = await ClanMembership.findOneAndUpdate(
            { clanId: clan._id, userId: user._id },
            {
                $set: {
                    role,
                    inputBranch: role === 'clan_owner' ? null : inputBranch,
                    status: 'active',
                    invitedBy: req.user.id,
                    joinedAt: new Date()
                },
                $setOnInsert: { clanId: clan._id, userId: user._id }
            },
            { upsert: true, new: true, runValidators: true }
        );
        return res.status(201).json({
            success: true,
            membership: {
                clanId: String(membership.clanId),
                userId: String(membership.userId),
                email: user.email,
                displayName: user.displayName || '',
                role: membership.role,
                inputBranch: membership.inputBranch || null,
                status: membership.status
            }
        });
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ success: false, message: 'Email này đã được cấp quyền trong dòng họ.' });
        console.error('Invite Google email failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể cấp quyền email cho dòng họ.' });
    }
});

router.get('/clans/:clanId/memberships', isClanManager, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.clanId)) return res.status(400).json({ success: false, message: 'Mã dòng họ không hợp lệ.' });
        const memberships = await ClanMembership.find({ clanId: req.params.clanId })
            .populate('userId', 'username email displayName platformRole authProvider')
            .sort({ createdAt: -1 }).lean();
        return res.json({ success: true, memberships });
    } catch (error) {
        console.error('List clan memberships failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể tải thành viên dòng họ.' });
    }
});

router.get('/clans', isSuperAdmin, async (req, res) => {
    try {
        const clans = await Clan.find({}).sort({ createdAt: -1 }).lean();
        const clanIds = clans.map(clan => clan._id);
        const counts = await ClanMembership.aggregate([
            { $match: { clanId: { $in: clanIds }, status: 'active' } },
            { $group: { _id: '$clanId', members: { $sum: 1 } } }
        ]);
        const countMap = new Map(counts.map(item => [String(item._id), item.members]));
        return res.json({ success: true, clans: clans.map(clan => ({
            ...clan, activeMemberships: countMap.get(String(clan._id)) || 0
        })) });
    } catch (error) {
        console.error('Platform clan listing failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể tải danh sách dòng họ.' });
    }
});

router.post('/clans', isSuperAdmin, async (req, res) => {
    try {
        const name = String(req.body?.name || '').trim();
        const description = String(req.body?.description || '').trim();
        const slug = slugify(req.body?.slug || name);
        if (!name || name.length > 160) return res.status(400).json({ success: false, message: 'Tên dòng họ phải có từ 1 đến 160 ký tự.' });
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return res.status(400).json({ success: false, message: 'Mã định danh dòng họ không hợp lệ.' });
        if (await Clan.exists({ slug })) return res.status(409).json({ success: false, message: 'Mã định danh dòng họ đã được sử dụng.' });
        const clan = await Clan.create({ name, slug, description, status: 'active', createdBy: req.user.id });
        await ClanMembership.create({
            clanId: clan._id, userId: req.user.id, role: 'clan_owner',
            status: 'active', invitedBy: req.user.id, joinedAt: new Date()
        });
        await User.updateOne({ _id: req.user.id }, { $set: { accessApproved: true } });
        return res.status(201).json({ success: true, clan });
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ success: false, message: 'Mã định danh dòng họ đã tồn tại.' });
        console.error('Create clan failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể tạo dòng họ.' });
    }
});

router.patch('/clans/:clanId/google-sheets', isSuperAdmin, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.clanId)) return res.status(400).json({ success: false, message: 'Mã dòng họ không hợp lệ.' });
        const spreadsheetId = String(req.body?.spreadsheetId || '').trim();
        if (spreadsheetId && !/^[a-zA-Z0-9_-]{20,}$/.test(spreadsheetId)) return res.status(400).json({ success: false, message: 'Spreadsheet ID không hợp lệ.' });
        const clan = await Clan.findByIdAndUpdate(req.params.clanId, {
            $set: {
                'googleSheets.spreadsheetId': spreadsheetId,
                'googleSheets.enabled': Boolean(spreadsheetId),
                'googleSheets.lastSyncStatus': 'idle',
                'googleSheets.lastSyncMessage': ''
            }
        }, { new: true, runValidators: true });
        if (!clan) return res.status(404).json({ success: false, message: 'Không tìm thấy dòng họ.' });
        return res.json({ success: true, googleSheets: {
            enabled: Boolean(clan.googleSheets?.enabled),
            spreadsheetId: clan.googleSheets?.spreadsheetId || ''
        } });
    } catch (error) {
        console.error('Configure clan Google Sheets failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể cấu hình Google Sheets cho dòng họ.' });
    }
});

router.patch('/clans/:clanId/status', isSuperAdmin, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.clanId)) return res.status(400).json({ success: false, message: 'Mã dòng họ không hợp lệ.' });
        const allowed = ['active', 'suspended', 'archived', 'pending'];
        if (!allowed.includes(req.body?.status)) return res.status(400).json({ success: false, message: 'Trạng thái không hợp lệ.' });
        const clan = await Clan.findByIdAndUpdate(req.params.clanId, { $set: { status: req.body.status } }, { new: true });
        if (!clan) return res.status(404).json({ success: false, message: 'Không tìm thấy dòng họ.' });
        return res.json({ success: true, clan });
    } catch (error) {
        console.error('Update clan status failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể cập nhật trạng thái dòng họ.' });
    }
});

// List membership records for the platform administrator or the corresponding clan owner.
router.get('/clans/:clanId/memberships', auth, isClanManager, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.clanId)) return res.status(400).json({ success: false, message: 'Mã dòng họ không hợp lệ.' });
        const memberships = await ClanMembership.find({ clanId: req.params.clanId })
            .populate('userId', 'username email displayName platformRole authProvider')
            .sort({ createdAt: -1 }).lean();
        return res.json({ success: true, memberships });
    } catch (error) {
        console.error('List clan memberships failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể tải thành viên dòng họ.' });
    }
});

// Email-based invitations are managed by the clan owner or platform administrator.
// Invited accounts must sign in with Google once so their verified email is registered.
router.post('/clans/:clanId/memberships', auth, isClanManager, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.clanId)) return res.status(400).json({ success: false, message: 'Mã dòng họ không hợp lệ.' });
        const email = normalizeEmail(req.body?.email);
        const role = req.body?.role || 'viewer';
        const inputBranch = req.body?.inputBranch ? String(req.body.inputBranch) : null;
        if (!isValidEmail(email)) return res.status(400).json({ success: false, message: 'Vui lòng nhập địa chỉ Google email hợp lệ.' });
        if (!['clan_owner', 'editor', 'viewer'].includes(role) || (inputBranch && !['1', '2', '3', '4'].includes(inputBranch))) {
            return res.status(400).json({ success: false, message: 'Vai trò hoặc quyền chi không hợp lệ.' });
        }

        const [clan, user] = await Promise.all([
            Clan.findOne({ _id: req.params.clanId, status: 'active' }),
            User.findOne({ email }).select('_id username email displayName')
        ]);
        if (!clan) return res.status(404).json({ success: false, message: 'Không tìm thấy dòng họ hoặc dòng họ không hoạt động.' });
        if (!user) return res.status(404).json({
            success: false,
            code: 'GOOGLE_ACCOUNT_NOT_FOUND',
            message: 'Email này chưa được xác thực bằng Google. Hãy yêu cầu người đó đăng nhập Google trước, sau đó cấp quyền lại.'
        });

        const membership = await ClanMembership.findOneAndUpdate(
            { clanId: clan._id, userId: user._id },
            {
                $set: {
                    role,
                    inputBranch: role === 'clan_owner' ? null : inputBranch,
                    status: 'active',
                    invitedBy: req.user.id,
                    joinedAt: new Date()
                },
                $setOnInsert: { clanId: clan._id, userId: user._id }
            },
            { upsert: true, new: true, runValidators: true }
        );
        return res.status(201).json({
            success: true,
            membership: {
                clanId: String(clan._id),
                userId: String(user._id),
                email: user.email,
                displayName: user.displayName || '',
                role: membership.role,
                inputBranch: membership.inputBranch || null,
                status: membership.status
            }
        });
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ success: false, message: 'Email này đã được cấp quyền trong dòng họ.' });
        console.error('Assign clan membership failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể cấp quyền email cho dòng họ.' });
    }
});

module.exports = router;

const express = require('express');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const Clan = require('../models/Clan');
const ClanMembership = require('../models/ClanMembership');
const User = require('../models/User');
const ClanInvitation = require('../models/ClanInvitation');
const crypto = require('crypto');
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


async function verifyClanSpreadsheet(spreadsheetId) {
    let google;
    try { google = require('googleapis').google; }
    catch (_) { throw new Error('Máy chủ chưa cài thư viện kết nối Google Sheets (googleapis).'); }
    const clientEmail = process.env.GOOGLE_CLIENT_EMAIL;
    let privateKey = process.env.GOOGLE_PRIVATE_KEY;
    if (privateKey) {
        if (privateKey.startsWith('"') && privateKey.endsWith('"')) privateKey = privateKey.slice(1, -1);
        privateKey = privateKey.replace(/\\n/g, '\n');
    }
    if (!clientEmail || !privateKey) {
        throw new Error('Máy chủ chưa cấu hình GOOGLE_CLIENT_EMAIL hoặc GOOGLE_PRIVATE_KEY.');
    }
    const authClient = new google.auth.GoogleAuth({
        credentials: { client_email: clientEmail, private_key: privateKey },
        scopes: ['https://www.googleapis.com/auth/spreadsheets']
    });
    const sheets = google.sheets({ version: 'v4', auth: authClient });
    const meta = await sheets.spreadsheets.get({
        spreadsheetId,
        fields: 'spreadsheetId,properties(title),sheets(properties(title,gridProperties(rowCount,columnCount)))'
    });
    const sheetMap = new Map((meta.data.sheets || []).map(item => [item.properties.title, item.properties]));
    const missing = ['Data', 'dData'].filter(name => !sheetMap.has(name));
    if (missing.length) throw new Error('Kết nối được tệp "' + (meta.data.properties?.title || 'Google Sheets') + '" nhưng thiếu sheet bắt buộc: ' + missing.join(', ') + '. Hãy tạo đúng tên Data và dData.');
    const [data, spouse] = await Promise.all([
        sheets.spreadsheets.values.get({ spreadsheetId, range: 'Data!A1:ZZ1' }),
        sheets.spreadsheets.values.get({ spreadsheetId, range: 'dData!A1:ZZ1' })
    ]);
    const dataHeaders = (data.data.values || [])[0] || [];
    const spouseHeaders = (spouse.data.values || [])[0] || [];
    if (!dataHeaders.length || !spouseHeaders.length) {
        throw new Error('Hai sheet Data và dData phải có hàng tiêu đề ở dòng 1. Chưa lưu cấu hình.');
    }
    const normalize = value => String(value || '').trim().toLowerCase().replace(/[\\s_]+/g, '');
    const hasId = headers => headers.some(value => ['id', 'ma', 'memberid', 'mã'].includes(normalize(value)));
    if (!hasId(dataHeaders) || !hasId(spouseHeaders)) {
        throw new Error('Không tìm thấy cột ID/Mã thành viên ở dòng tiêu đề của cả hai sheet.');
    }
    return {
        title: meta.data.properties?.title || '',
        sheets: ['Data', 'dData'].map(name => ({
            name,
            columns: (name === 'Data' ? dataHeaders : spouseHeaders).length,
            rows: Number(sheetMap.get(name)?.gridProperties?.rowCount || 0)
        })),
        serviceAccount: clientEmail
    };
}

const slugify = value => String(value || '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
    .replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

router.post('/me/clans', async (req, res) => {
    let createdClan = null;
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại.' });
        if (user.authProvider !== 'google' || !user.googleSubject) {
            return res.status(403).json({ success: false, code: 'GOOGLE_VERIFICATION_REQUIRED', message: 'Vui lòng đăng nhập bằng Google đã xác thực trước khi tạo dòng họ.' });
        }
        const existingMembership = await ClanMembership.exists({ userId: user._id, status: 'active' });
        if (existingMembership) {
            return res.status(409).json({ success: false, code: 'CLAN_ALREADY_ASSIGNED', message: 'Tài khoản đã tham gia dòng họ. Hãy chọn không gian hiện có.' });
        }

        const name = String(req.body?.name || '').trim();
        const description = String(req.body?.description || '').trim();
        if (!name || name.length > 160) {
            return res.status(400).json({ success: false, message: 'Tên dòng họ phải có từ 1 đến 160 ký tự.' });
        }
        if (description.length > 2000) {
            return res.status(400).json({ success: false, message: 'Mô tả không được vượt quá 2.000 ký tự.' });
        }
        const baseSlug = slugify(name);
        if (!baseSlug) return res.status(400).json({ success: false, message: 'Không thể tạo mã định danh từ tên dòng họ. Vui lòng nhập tên khác.' });
        let slug = baseSlug;
        for (let suffix = 2; await Clan.exists({ slug }); suffix += 1) {
            slug = `${baseSlug}-${suffix}`;
            if (suffix > 100) throw new Error('Không thể tạo mã định danh duy nhất cho dòng họ.');
        }

        createdClan = await Clan.create({
            name, slug, description, status: 'active', createdBy: user._id
        });
        const membership = await ClanMembership.create({
            clanId: createdClan._id,
            userId: user._id,
            role: 'clan_owner',
            status: 'active',
            invitedBy: user._id,
            joinedAt: new Date()
        });

        const token = require('jsonwebtoken').sign({
            id: String(user._id),
            username: user.username,
            email: user.email || '',
            platformRole: user.platformRole || 'user',
            clanId: String(createdClan._id),
            role: 'owner',
            inputBranch: null,
            membershipRole: membership.role
        }, require('../utils/jwt-secret'), { expiresIn: '2h' });

        return res.status(201).json({
            success: true,
            token,
            clan: { id: String(createdClan._id), _id: String(createdClan._id), name: createdClan.name, slug: createdClan.slug },
            role: 'owner',
            membershipRole: 'clan_owner',
            inputBranch: null
        });
    } catch (error) {
        // Keep clan and owner membership consistent if the second write fails.
        if (createdClan?._id) {
            try {
                await ClanMembership.deleteOne({ clanId: createdClan._id, userId: req.user.id });
                await Clan.deleteOne({ _id: createdClan._id, createdBy: req.user.id });
            } catch (cleanupError) {
                console.error('Rollback incomplete clan creation failed:', cleanupError);
            }
        }
        if (error.code === 11000) {
            return res.status(409).json({ success: false, message: 'Mã định danh dòng họ vừa được sử dụng. Vui lòng thử lại.' });
        }
        console.error('Self-service clan creation failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể tạo dòng họ. Vui lòng thử lại.' });
    }
});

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
            membership.role === 'viewer' ? 'viewer' : 'viewer'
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
        return res.status(500).json({ success: false, message: 'Không thể mở Gia phả.' });
    }
});


async function sendClanInvitationEmail({ email, clanName, role, inviteUrl }) {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.RESEND_FROM_EMAIL;
    if (!apiKey || !from) {
        const error = new Error('Máy chủ chưa cấu hình RESEND_API_KEY và RESEND_FROM_EMAIL.');
        error.code = 'EMAIL_NOT_CONFIGURED';
        throw error;
    }
    const roleLabel = role === 'editor' ? 'Biên tập viên' : 'Người xem';
    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            from, to: [email], subject: 'Lời mời tham gia ' + clanName + ' · Family Platform',
            html: '<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#172033;line-height:1.6"><h2>Bạn được mời tham gia ' + String(clanName).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])) + '</h2><p>Vai trò được cấp: <b>' + roleLabel + '</b>.</p><p>Đăng nhập bằng Google đúng địa chỉ email này để xác nhận lời mời.</p><p><a href="' + inviteUrl + '" style="display:inline-block;padding:12px 20px;background:#159aaa;color:white;text-decoration:none;border-radius:8px">Xem và chấp nhận lời mời</a></p><p>Liên kết có hiệu lực trong 7 ngày và chỉ sử dụng một lần.</p><p>Nếu bạn không mong đợi email này, có thể bỏ qua.</p></div>'
        })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(data.message || 'Resend không gửi được email mời.');
        error.code = 'EMAIL_DELIVERY_FAILED';
        throw error;
    }
    return data;
}

router.post('/clans/:clanId/invitations', isClanManager, async (req, res) => {
    let invitation;
    try {
        if (!mongoose.isValidObjectId(req.params.clanId)) return res.status(400).json({ success: false, message: 'Mã dòng họ không hợp lệ.' });
        const email = normalizeEmail(req.body?.email);
        const role = req.body?.role || 'viewer';
        const inputBranch = req.body?.inputBranch ? String(req.body.inputBranch) : null;
        if (!isValidEmail(email)) return res.status(400).json({ success: false, message: 'Địa chỉ email không hợp lệ.' });
        if (!['editor', 'viewer'].includes(role) || (inputBranch && !['1', '2', '3', '4'].includes(inputBranch))) {
            return res.status(400).json({ success: false, message: 'Vai trò hoặc quyền chi không hợp lệ.' });
        }
        const clan = await Clan.findOne({ _id: req.params.clanId, status: 'active' }).lean();
        if (!clan) return res.status(404).json({ success: false, message: 'Không tìm thấy dòng họ đang hoạt động.' });
        const existingUser = await User.findOne({ email }).select('_id');
        if (existingUser && await ClanMembership.exists({ clanId: clan._id, userId: existingUser._id, status: 'active' })) {
            return res.status(409).json({ success: false, code: 'ALREADY_MEMBER', message: 'Email này đã là thành viên của dòng họ.' });
        }
        const baseUrl = String(process.env.APP_BASE_URL || '').replace(/\/$/, '');
        if (!baseUrl || !/^https:\/\//i.test(baseUrl)) {
            return res.status(503).json({ success: false, code: 'INVITATION_CONFIG_REQUIRED', message: 'Chưa cấu hình APP_BASE_URL (địa chỉ HTTPS của ứng dụng).' });
        }
        if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) {
            return res.status(503).json({ success: false, code: 'EMAIL_NOT_CONFIGURED', message: 'Chưa cấu hình RESEND_API_KEY và RESEND_FROM_EMAIL trên máy chủ.' });
        }
        const now = new Date();
        const rawToken = crypto.randomBytes(32).toString('base64url');
        invitation = await ClanInvitation.create({
            clanId: clan._id, email, role, inputBranch: role === 'editor' ? inputBranch : null,
            tokenHash: crypto.createHash('sha256').update(rawToken).digest('hex'),
            status: 'pending', invitedBy: req.user.id, expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
        });
        const inviteUrl = baseUrl + '/accept-invitation.html?token=' + encodeURIComponent(rawToken);
        await sendClanInvitationEmail({ email, clanName: clan.name, role, inviteUrl });
        // Keep previous invitations valid unless the replacement email was sent successfully.
        await ClanInvitation.updateMany({ clanId: clan._id, email, status: 'pending', _id: { $ne: invitation._id } }, { $set: { status: 'revoked' } }).catch(error => {
            console.warn('Could not revoke previous clan invitations after successful delivery:', error.message);
        });
        return res.status(201).json({ success: true, message: 'Đã gửi lời mời qua email.', invitation: {
            id: String(invitation._id), email, role, inputBranch: invitation.inputBranch,
            status: invitation.status, expiresAt: invitation.expiresAt
        }});
    } catch (error) {
        if (invitation?._id) await ClanInvitation.deleteOne({ _id: invitation._id }).catch(() => {});
        console.error('Create clan invitation failed:', error);
        const status = error.code === 'EMAIL_NOT_CONFIGURED' || error.code === 'INVITATION_CONFIG_REQUIRED' ? 503 : 502;
        return res.status(status).json({ success: false, code: error.code || 'INVITATION_SEND_FAILED', message: error.message || 'Không thể gửi lời mời.' });
    }
});

router.get('/clans/:clanId/invitations', isClanManager, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.clanId)) return res.status(400).json({ success: false, message: 'Mã dòng họ không hợp lệ.' });
        await ClanInvitation.updateMany({ clanId: req.params.clanId, status: 'pending', expiresAt: { $lte: new Date() } }, { $set: { status: 'expired' } });
        const invitations = await ClanInvitation.find({ clanId: req.params.clanId })
            .select('-tokenHash').sort({ createdAt: -1 }).limit(100).lean();
        return res.json({ success: true, invitations });
    } catch (error) {
        console.error('List clan invitations failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể tải lời mời.' });
    }
});

router.delete('/clans/:clanId/invitations/:invitationId', isClanManager, async (req, res) => {
    try {
        if (![req.params.clanId, req.params.invitationId].every(mongoose.isValidObjectId)) return res.status(400).json({ success: false, message: 'Mã lời mời không hợp lệ.' });
        const invitation = await ClanInvitation.findOneAndUpdate(
            { _id: req.params.invitationId, clanId: req.params.clanId, status: 'pending' },
            { $set: { status: 'revoked' } }, { new: true }
        );
        if (!invitation) return res.status(404).json({ success: false, message: 'Không tìm thấy lời mời đang chờ.' });
        return res.json({ success: true, message: 'Đã thu hồi lời mời.' });
    } catch (error) {
        console.error('Revoke clan invitation failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể thu hồi lời mời.' });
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


router.patch('/clans/:clanId/memberships/:userId', isClanManager, async (req, res) => {
    try {
        const { clanId, userId } = req.params;
        if (![clanId, userId].every(mongoose.isValidObjectId)) return res.status(400).json({ success: false, message: 'Mã thành viên không hợp lệ.' });
        const membership = await ClanMembership.findOne({ clanId, userId });
        if (!membership) return res.status(404).json({ success: false, message: 'Không tìm thấy quyền thành viên.' });
        if (membership.role === 'clan_owner') return res.status(403).json({ success: false, message: 'Không thể thay đổi quyền của Chủ dòng họ tại màn hình này.' });
        const updates = {};
        if (req.body?.role !== undefined) {
            if (!['editor', 'viewer'].includes(req.body.role)) return res.status(400).json({ success: false, message: 'Vai trò không hợp lệ.' });
            updates.role = req.body.role;
            if (req.body.role === 'viewer') updates.inputBranch = null;
        }
        if (req.body?.inputBranch !== undefined) {
            const branch = req.body.inputBranch ? String(req.body.inputBranch) : null;
            if (branch && !['1', '2', '3', '4'].includes(branch)) return res.status(400).json({ success: false, message: 'Chi phái không hợp lệ.' });
            updates.inputBranch = updates.role === 'viewer' ? null : branch;
        }
        if (req.body?.status !== undefined) {
            if (!['active', 'suspended'].includes(req.body.status)) return res.status(400).json({ success: false, message: 'Trạng thái không hợp lệ.' });
            updates.status = req.body.status;
        }
        if (!Object.keys(updates).length) return res.status(400).json({ success: false, message: 'Không có nội dung cần cập nhật.' });
        Object.assign(membership, updates);
        await membership.save();
        return res.json({ success: true, message: 'Đã cập nhật quyền thành viên.', membership: {
            userId: String(membership.userId), role: membership.role, inputBranch: membership.inputBranch || null, status: membership.status
        }});
    } catch (error) {
        console.error('Update clan membership failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể cập nhật quyền thành viên.' });
    }
});

router.delete('/clans/:clanId/memberships/:userId', isClanManager, async (req, res) => {
    try {
        const { clanId, userId } = req.params;
        if (![clanId, userId].every(mongoose.isValidObjectId)) return res.status(400).json({ success: false, message: 'Mã thành viên không hợp lệ.' });
        const membership = await ClanMembership.findOne({ clanId, userId });
        if (!membership) return res.status(404).json({ success: false, message: 'Không tìm thấy quyền thành viên.' });
        if (membership.role === 'clan_owner') return res.status(403).json({ success: false, message: 'Không thể xóa Chủ dòng họ.' });
        await ClanMembership.deleteOne({ _id: membership._id });
        return res.json({ success: true, message: 'Đã gỡ thành viên khỏi dòng họ.' });
    } catch (error) {
        console.error('Remove clan membership failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể gỡ thành viên.' });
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


router.get('/overview', isSuperAdmin, async (req, res) => {
    try {
        const clans = await Clan.find({}).select('_id status googleSheets.enabled').lean();
        const clanIds = clans.map(clan => clan._id);
        if (!clanIds.length) {
            return res.json({ success: true, metrics: {
                totalClans: 0, totalMembers: 0, activeMemberships: 0, activeAccounts: 0, totalArchives: 0,
                totalPosts: 0, mapFeatures: 0, membersWithLocation: 0, clansWithMembers: 0, sheetsConfigured: 0
            }, statusCounts: { active: 0, pending: 0, suspended: 0, archived: 0 } });
        }
        const inScope = { clanId: { $in: clanIds } };
        const db = mongoose.connection.db;
        // Use explicit collection-level aggregation for platform-wide totals.
        // Tenant model hooks intentionally reject unscoped cross-clan queries.
        const [memberStats, membershipStats, accountStats, archiveStats, postStats, mapStats, locationStats] = await Promise.all([
            db.collection('members').aggregate([
                { $match: inScope },
                { $group: { _id: '$clanId', total: { $sum: 1 }, located: { $sum: { $cond: [
                    { $and: [{ $ne: ['$latitude', null] }, { $ne: ['$longitude', null] }] }, 1, 0
                ] } } } }
            ]).toArray(),
            ClanMembership.aggregate([
                { $match: { clanId: { $in: clanIds }, status: 'active' } },
                { $group: { _id: '$clanId', users: { $addToSet: '$userId' } } },
                { $project: { total: { $size: '$users' } } }
            ]),
            ClanMembership.aggregate([
                { $match: { clanId: { $in: clanIds }, status: 'active' } },
                { $group: { _id: null, users: { $addToSet: '$userId' } } },
                { $project: { total: { $size: '$users' } } }
            ]),
            db.collection('archive_items').aggregate([
                { $match: inScope }, { $group: { _id: '$clanId', total: { $sum: 1 } } }
            ]).toArray(),
            db.collection('posts').aggregate([
                { $match: inScope }, { $group: { _id: '$clanId', total: { $sum: 1 } } }
            ]).toArray(),
            db.collection('mapfeatures').aggregate([
                { $match: inScope }, { $group: { _id: '$clanId', total: { $sum: 1 } } }
            ]).toArray(),
            db.collection('members').countDocuments({
                ...inScope, latitude: { $ne: null }, longitude: { $ne: null }
            })
        ]);
        const toMap = rows => new Map(rows.map(row => [String(row._id), row]));
        const membersByClan = toMap(memberStats), membershipsByClan = toMap(membershipStats);
        const archivesByClan = toMap(archiveStats), postsByClan = toMap(postStats), mapsByClan = toMap(mapStats);
        const statsByClan = {};
        let totalMembers = 0, activeMemberships = 0, totalArchives = 0, totalPosts = 0, mapFeatures = 0, clansWithMembers = 0;
        for (const clan of clans) {
            const id = String(clan._id);
            const stats = {
                members: membersByClan.get(id)?.total || 0,
                memberships: membershipsByClan.get(id)?.total || 0,
                archives: archivesByClan.get(id)?.total || 0,
                posts: postsByClan.get(id)?.total || 0,
                mapFeatures: mapsByClan.get(id)?.total || 0
            };
            statsByClan[id] = stats;
            totalMembers += stats.members; activeMemberships += stats.memberships;
            totalArchives += stats.archives; totalPosts += stats.posts; mapFeatures += stats.mapFeatures;
            if (stats.members > 0) clansWithMembers += 1;
        }
        const statusCounts = { active: 0, pending: 0, suspended: 0, archived: 0 };
        clans.forEach(clan => { if (Object.hasOwn(statusCounts, clan.status)) statusCounts[clan.status] += 1; });
        return res.json({
            success: true,
            metrics: {
                totalClans: clans.length, totalMembers, activeMemberships,
                activeAccounts: accountStats[0]?.total || 0, totalArchives,
                totalPosts, mapFeatures, membersWithLocation: locationStats, clansWithMembers,
                sheetsConfigured: clans.filter(clan => clan.googleSheets?.enabled && clan.googleSheets?.spreadsheetId).length
            },
            statusCounts,
            statsByClan
        });
    } catch (error) {
        console.error('Platform overview aggregation failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể tổng hợp số liệu nền tảng.' });
    }
});

router.get('/clans', isSuperAdmin, async (req, res) => {
    try {
        const clans = await Clan.find({}).sort({ createdAt: -1 }).lean();
        const clanIds = clans.map(clan => clan._id);
        if (!clanIds.length) return res.json({ success: true, clans: [] });

        // Count actual family members from the tenant-scoped members collection.
        // Memberships are accounts with access, not family members.
        const inScope = { clanId: { $in: clanIds } };
        const [memberCounts, membershipCounts, archiveCounts] = await Promise.all([
            mongoose.connection.db.collection('members').aggregate([
                { $match: inScope },
                { $group: { _id: '$clanId', total: { $sum: 1 } } }
            ]).toArray(),
            ClanMembership.aggregate([
                { $match: { clanId: { $in: clanIds }, status: 'active' } },
                { $group: { _id: '$clanId', total: { $sum: 1 } } }
            ]),
            mongoose.connection.db.collection('archive_items').aggregate([
                { $match: inScope },
                { $group: { _id: '$clanId', total: { $sum: 1 } } }
            ]).toArray()
        ]);
        const toMap = rows => new Map(rows.map(row => [String(row._id), row.total]));
        const membersByClan = toMap(memberCounts);
        const membershipsByClan = toMap(membershipCounts);
        const archivesByClan = toMap(archiveCounts);
        return res.json({
            success: true,
            clans: clans.map(clan => {
                const id = String(clan._id);
                const stats = {
                    members: membersByClan.get(id) || 0,
                    memberships: membershipsByClan.get(id) || 0,
                    archives: archivesByClan.get(id) || 0
                };
                return { ...clan, stats, activeMemberships: stats.memberships };
            })
        });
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
        if (!spreadsheetId || !/^[a-zA-Z0-9_-]{20,}$/.test(spreadsheetId)) {
            return res.status(400).json({ success: false, message: 'Vui lòng nhập Spreadsheet ID hợp lệ.' });
        }
        // Verify actual access and required tabs before persisting the setting.
        const verification = await verifyClanSpreadsheet(spreadsheetId);
        const clan = await Clan.findByIdAndUpdate(req.params.clanId, {
            $set: {
                'googleSheets.spreadsheetId': spreadsheetId,
                'googleSheets.enabled': true,
                'googleSheets.lastSyncStatus': 'idle',
                'googleSheets.lastSyncMessage': 'Đã kiểm tra quyền truy cập và tìm thấy Data, dData.'
            }
        }, { new: true, runValidators: true });
        if (!clan) return res.status(404).json({ success: false, message: 'Không tìm thấy dòng họ.' });
        return res.json({ success: true, verified: true, verification, googleSheets: {
            enabled: true, spreadsheetId, lastSyncStatus: clan.googleSheets?.lastSyncStatus,
            lastSyncMessage: clan.googleSheets?.lastSyncMessage
        }, message: 'Đã kết nối và lưu cấu hình Google Sheets thành công.' });
    } catch (error) {
        const status = Number(error.code || error.response?.status);
        const reason = status === 403
            ? 'Google từ chối quyền truy cập. Hãy chia sẻ bảng tính cho Service Account với quyền Người chỉnh sửa.'
            : status === 404
                ? 'Không tìm thấy bảng tính. Kiểm tra lại Spreadsheet ID và quyền chia sẻ.'
                : error.message || 'Không thể kiểm tra Google Sheets.';
        console.error('Verify clan Google Sheets failed:', error);
        return res.status(status === 403 ? 403 : status === 404 ? 404 : 400).json({ success: false, message: reason });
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


// --- Super Admin: tenant data backup and controlled deletion ---
const PLATFORM_TENANT_COLLECTIONS = [
    'members', 'activities', 'member_audits', 'member_timeline_milestones',
    'archive_items', 'clan_book_contents', 'contributionrequests',
    'mapfeatures', 'member_sequences', 'posts'
];
const PLATFORM_MEMBER_COLLECTIONS = [
    'members', 'member_audits', 'member_timeline_milestones', 'member_sequences'
];

function platformEncode(value) {
    if (value == null) return value;
    if (value instanceof Date) return { $familyType: 'Date', value: value.toISOString() };
    if (Buffer.isBuffer(value)) return { $familyType: 'Buffer', value: value.toString('base64') };
    if (value._bsontype === 'ObjectId' && value.toHexString) return { $familyType: 'ObjectId', value: value.toHexString() };
    if (Array.isArray(value)) return value.map(platformEncode);
    if (typeof value === 'object') {
        const result = {};
        for (const [key, item] of Object.entries(value)) result[key] = platformEncode(item);
        return result;
    }
    return value;
}
function platformChecksum(payload) {
    const crypto = require('crypto');
    const copy = { ...payload };
    delete copy.checksum;
    return crypto.createHash('sha256').update(JSON.stringify(copy)).digest('hex');
}
async function buildPlatformClanBackup(clan) {
    const collections = {}, counts = {};
    for (const name of PLATFORM_TENANT_COLLECTIONS) {
        const collection = mongoose.connection.db.collection(name);
        const unassigned = await collection.countDocuments({ $or: [{ clanId: { $exists: false } }, { clanId: null }] });
        if (unassigned) {
            const error = new Error('Collection ' + name + ' còn ' + unassigned + ' bản ghi chưa gắn clanId. Không thể tạo bản sao lưu đầy đủ an toàn.');
            error.status = 409;
            throw error;
        }
        const rows = await collection.find({ clanId: clan._id }).toArray();
        collections[name] = rows.map(platformEncode);
        counts[name] = rows.length;
    }
    const payload = {
        format: 'family-platform-super-admin-clan-backup',
        version: 1,
        app: 'Family Platform',
        clanId: String(clan._id),
        clanName: clan.name,
        clanSlug: clan.slug,
        createdAt: new Date().toISOString(),
        collections,
        counts,
        externalAssetsIncluded: false
    };
    payload.checksum = platformChecksum(payload);
    return payload;
}

router.get('/clans/:clanId/data-management', isSuperAdmin, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.clanId)) return res.status(400).json({ success: false, message: 'Mã dòng họ không hợp lệ.' });
        const clan = await Clan.findById(req.params.clanId).lean();
        if (!clan) return res.status(404).json({ success: false, message: 'Không tìm thấy dòng họ.' });
        const counts = {};
        for (const name of PLATFORM_TENANT_COLLECTIONS) {
            counts[name] = await mongoose.connection.db.collection(name).countDocuments({ clanId: clan._id });
        }
        const latestBackup = await mongoose.connection.db.collection('platform_clan_backups')
            .findOne({ clanId: clan._id }, { sort: { createdAt: -1 } });
        return res.json({
            success: true,
            clan: { id: String(clan._id), name: clan.name, slug: clan.slug, status: clan.status },
            counts,
            totalRecords: Object.values(counts).reduce((sum, value) => sum + value, 0),
            latestBackup: latestBackup ? { id: String(latestBackup._id), createdAt: latestBackup.createdAt, counts: latestBackup.counts } : null,
            externalAssetsIncluded: false
        });
    } catch (error) {
        console.error('Platform data-management preview failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể kiểm kê dữ liệu dòng họ.' });
    }
});

router.post('/clans/:clanId/data-backup', isSuperAdmin, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.clanId)) return res.status(400).json({ success: false, message: 'Mã dòng họ không hợp lệ.' });
        const clan = await Clan.findById(req.params.clanId).lean();
        if (!clan) return res.status(404).json({ success: false, message: 'Không tìm thấy dòng họ.' });
        const backup = await buildPlatformClanBackup(clan);
        const body = JSON.stringify(backup);
        const size = Buffer.byteLength(body);
        if (size > 45 * 1024 * 1024) return res.status(413).json({ success: false, message: 'Bản sao lưu vượt quá giới hạn 45 MB.' });
        const record = await mongoose.connection.db.collection('platform_clan_backups').insertOne({
            clanId: clan._id, clanName: clan.name, checksum: backup.checksum, fileSize: size,
            counts: backup.counts, createdAt: new Date(), createdBy: req.user.id, createdByEmail: req.user.email
        });
        res.set({
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="family-platform-' + clan.slug + '-backup-' + new Date().toISOString().slice(0, 10) + '.json"',
            'Cache-Control': 'no-store',
            'X-Backup-Id': String(record.insertedId),
            'Access-Control-Expose-Headers': 'X-Backup-Id'
        });
        return res.send(body);
    } catch (error) {
        console.error('Platform clan backup failed:', error);
        return res.status(error.status || 500).json({ success: false, message: error.status === 409 ? error.message : 'Không thể tạo bản sao lưu dòng họ.' });
    }
});

router.post('/clans/:clanId/delete-data', isSuperAdmin, async (req, res) => {
    const session = await mongoose.startSession();
    try {
        if (!mongoose.isValidObjectId(req.params.clanId)) return res.status(400).json({ success: false, message: 'Mã dòng họ không hợp lệ.' });
        const clan = await Clan.findById(req.params.clanId).session(session);
        if (!clan) return res.status(404).json({ success: false, message: 'Không tìm thấy dòng họ.' });
        if (String(req.body?.confirmName || '').trim() !== clan.name) {
            return res.status(400).json({ success: false, message: 'Tên dòng họ xác nhận chưa chính xác.' });
        }
        if (!mongoose.isValidObjectId(req.body?.backupId)) return res.status(400).json({ success: false, message: 'Cần tạo và tải bản sao lưu trước khi xóa.' });
        const backupRecord = await mongoose.connection.db.collection('platform_clan_backups').findOne({
            _id: new mongoose.Types.ObjectId(req.body.backupId), clanId: clan._id
        });
        if (!backupRecord) return res.status(409).json({ success: false, message: 'Không tìm thấy bản sao lưu hợp lệ cho đúng dòng họ này.' });
        const mode = req.body?.mode;
        if (!['members', 'all'].includes(mode)) return res.status(400).json({ success: false, message: 'Phạm vi xóa không hợp lệ.' });
        const targets = mode === 'members' ? PLATFORM_MEMBER_COLLECTIONS : PLATFORM_TENANT_COLLECTIONS;
        const deleted = {};
        await session.withTransaction(async () => {
            for (const name of targets) {
                const result = await mongoose.connection.db.collection(name).deleteMany({ clanId: clan._id }, { session });
                deleted[name] = result.deletedCount || 0;
            }
            await mongoose.connection.db.collection('platform_data_audit').insertOne({
                clanId: clan._id, clanName: clan.name, action: mode === 'members' ? 'delete_members' : 'delete_all_data',
                deletedCounts: deleted, backupId: backupRecord._id, actorId: req.user.id,
                actorEmail: req.user.email, createdAt: new Date()
            }, { session });
        });
        return res.json({
            success: true,
            message: mode === 'members' ? 'Đã xóa dữ liệu thành viên; thông tin dòng họ và tài khoản truy cập được giữ nguyên.' : 'Đã xóa toàn bộ dữ liệu nghiệp vụ; thông tin dòng họ và tài khoản truy cập được giữ nguyên.',
            deleted
        });
    } catch (error) {
        console.error('Platform clan data deletion failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể xóa dữ liệu. Giao dịch đã được hủy nếu cơ sở dữ liệu hỗ trợ transaction.' });
    } finally {
        await session.endSession();
    }
});

router.post('/clans/:clanId/delete-clan', isSuperAdmin, async (req, res) => {
    const session = await mongoose.startSession();
    try {
        if (!mongoose.isValidObjectId(req.params.clanId)) return res.status(400).json({ success: false, message: 'Mã dòng họ không hợp lệ.' });
        const clan = await Clan.findById(req.params.clanId).session(session);
        if (!clan) return res.status(404).json({ success: false, message: 'Không tìm thấy dòng họ.' });
        if (String(req.body?.confirmName || '').trim() !== clan.name) {
            return res.status(400).json({ success: false, message: 'Tên dòng họ xác nhận chưa chính xác.' });
        }
        if (!mongoose.isValidObjectId(req.body?.backupId)) return res.status(400).json({ success: false, message: 'Cần tạo và tải bản sao lưu trước khi xóa.' });
        const backupRecord = await mongoose.connection.db.collection('platform_clan_backups').findOne({
            _id: new mongoose.Types.ObjectId(req.body.backupId), clanId: clan._id
        });
        if (!backupRecord) return res.status(409).json({ success: false, message: 'Không tìm thấy bản sao lưu hợp lệ cho đúng dòng họ này.' });
        // Protect the platform owner account and all user accounts; only remove this clan's memberships.
        if (String(req.user.email || '').toLowerCase() === 'lecong12@gmail.com' && clan.slug === 'le-cong') {
            return res.status(403).json({ success: false, message: 'Không thể xóa không gian Họ Lê Công của tài khoản super_admin duy nhất.' });
        }
        await session.withTransaction(async () => {
            for (const name of PLATFORM_TENANT_COLLECTIONS) {
                await mongoose.connection.db.collection(name).deleteMany({ clanId: clan._id }, { session });
            }
            await ClanMembership.deleteMany({ clanId: clan._id }).session(session);
            await mongoose.connection.db.collection('platform_data_audit').insertOne({
                clanId: clan._id, clanName: clan.name, action: 'delete_clan',
                backupId: backupRecord._id, actorId: req.user.id, actorEmail: req.user.email,
                createdAt: new Date()
            }, { session });
            await Clan.deleteOne({ _id: clan._id }).session(session);
        });
        return res.json({ success: true, message: 'Đã xóa dòng họ và toàn bộ dữ liệu thuộc dòng họ. Tài khoản người dùng vẫn được giữ lại.' });
    } catch (error) {
        console.error('Platform clan deletion failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể xóa dòng họ. Giao dịch đã được hủy nếu cơ sở dữ liệu hỗ trợ transaction.' });
    } finally {
        await session.endSession();
    }
});

module.exports = router;

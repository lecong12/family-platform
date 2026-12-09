const mongoose = require('mongoose');
const Clan = require('../models/Clan');
const ClanMembership = require('../models/ClanMembership');

// Mount after normal authentication only on routes already migrated to tenant-scoped queries.
// Never accept a spreadsheet ID from the client.
const requireClanContext = async (req, res, next) => {
    const requestedClanId = String(req.header('X-Clan-Id') || req.params.clanId || '').trim();
    const tokenClanId = String(req.user?.clanId || '').trim();
    let clanId = tokenClanId || requestedClanId;

    try {
        // A clan-scoped session is cryptographically bound to exactly one clan.
        // A caller cannot switch tenant by editing X-Clan-Id.
        if (tokenClanId && requestedClanId && tokenClanId !== requestedClanId) {
            return res.status(403).json({ success: false, code: 'CLAN_SCOPE_MISMATCH', message: 'Phiên đăng nhập không có quyền truy cập dòng họ được yêu cầu.' });
        }
        if (!tokenClanId && !clanId && req.user?.platformRole !== 'super_admin') {
            const memberships = await ClanMembership.find({ userId: req.user?.id, status: 'active' }).select('clanId').limit(2).lean();
            if (memberships.length === 1) clanId = String(memberships[0].clanId);
            else if (memberships.length > 1) return res.status(409).json({ success: false, code: 'CLAN_SELECTION_REQUIRED', message: 'Tài khoản có nhiều dòng họ. Vui lòng chọn dòng họ và gửi X-Clan-Id.' });
            else return res.status(403).json({ success: false, message: 'Tài khoản chưa được cấp quyền truy cập dòng họ.' });
        }
        if (!mongoose.isValidObjectId(clanId)) return res.status(400).json({ success: false, code: 'CLAN_SELECTION_REQUIRED', message: 'Vui lòng chọn dòng họ trước khi truy cập dữ liệu.' });
        const clan = await Clan.findOne({ _id: clanId, status: 'active' }).lean();
        if (!clan) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy dòng họ hoặc dòng họ chưa hoạt động.' });
        }

        if (req.user?.platformRole === 'super_admin') {
            req.clan = clan;
            req.clanMembership = { role: 'super_admin', status: 'active' };
            req.user.role = 'owner';
            req.user.inputBranch = null;
            return next();
        }

        const membership = await ClanMembership.findOne({
            clanId: clan._id,
            userId: req.user?.id,
            status: 'active'
        }).lean();

        if (!membership) {
            return res.status(403).json({ success: false, message: 'Tài khoản chưa được cấp quyền truy cập dòng họ này.' });
        }

        req.clan = clan;
        req.clanMembership = membership;
        const membershipRole = { clan_owner: 'owner', editor: 'admin', viewer: 'viewer' }[membership.role] || 'viewer';
        req.user.role = membershipRole;
        req.user.inputBranch = membership.inputBranch || null;
        next();
    } catch (error) {
        console.error('Lỗi xác định phạm vi dòng họ:', error);
        res.status(500).json({ success: false, message: 'Không thể xác minh quyền truy cập dòng họ.' });
    }
};

const requireClanRole = (...allowedRoles) => (req, res, next) => {
    const role = req.clanMembership?.role;
    if (role === 'super_admin' || allowedRoles.includes(role)) return next();
    return res.status(403).json({ success: false, message: 'Bạn không có quyền thực hiện thao tác này trong dòng họ.' });
};

module.exports = { requireClanContext, requireClanRole };

const jwt = require('jsonwebtoken');
const JWT_SECRET = require('../utils/jwt-secret');
const User = require('../models/User');
const ClanMembership = require('../models/ClanMembership');
const { getPermissions } = require('../utils/permissions');
const { canViewGenealogy } = require('../utils/access-policy');
const { requireClanContext } = require('./clan-context');
const { runWithClanContext } = require('../utils/tenant-scope');

const auth = async (req, res, next) => {
    const authorization = req.header('Authorization') || '';
    const token = authorization.trim().replace(/^(?:Bearer\\s+)+/i, '').trim();
    if (!token) return res.status(401).json({ message: 'Truy cập bị từ chối. Vui lòng đăng nhập.' });
    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        if (!decoded.id || !/^[a-f\\d]{24}$/i.test(String(decoded.id))) {
            return res.status(401).json({ message: 'Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.' });
        }
        const user = await User.findById(decoded.id);
        if (!user) return res.status(401).json({ message: 'Tài khoản không còn tồn tại. Vui lòng đăng nhập lại.' });
        const permissions = getPermissions(user);
        if (!canViewGenealogy(user)) {
            const hasActiveMembership = await ClanMembership.exists({ userId: user._id, status: 'active' });
            if (!hasActiveMembership) return res.status(403).json({ message: 'Tài khoản này chưa được cấp quyền xem gia phả.' });
        }
        req.user = { id: String(user._id), username: user.username, platformRole: user.platformRole || 'user', ...permissions };
        return next();
    } catch (e) {
        if (e.name !== 'JsonWebTokenError' && e.name !== 'TokenExpiredError' && e.name !== 'NotBeforeError') {
            console.error('Lỗi xác thực tài khoản:', e);
            return res.status(500).json({ message: 'Không thể xác thực tài khoản.' });
        }
        return res.status(401).json({ message: e.name === 'TokenExpiredError'
            ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' : 'Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.' });
    }
};
const tenantAuth = (req, res, next) => auth(req, res, error => {
    if (error) return next(error);
    if (process.env.TENANT_DATA_ACCESS_READY !== 'true') {
        return res.status(503).json({
            success: false,
            code: 'TENANT_MIGRATION_REQUIRED',
            message: 'Dữ liệu dòng họ đang được bảo vệ trong giai đoạn chuyển đổi. Chỉ mở truy cập sau khi hoàn tất gắn clanId, tạo chỉ mục và kiểm thử cách ly dữ liệu.'
        });
    }
    return requireClanContext(req, res, () => runWithClanContext(req.clan._id, next));
});
module.exports = auth;
module.exports.tenantAuth = tenantAuth;

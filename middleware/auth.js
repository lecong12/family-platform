const jwt = require('jsonwebtoken');
const JWT_SECRET = require('../utils/jwt-secret');
const User = require('../models/User');
const ClanMembership = require('../models/ClanMembership');
const { getPermissions } = require('../utils/permissions');
const { canViewGenealogy } = require('../utils/access-policy');
const { requireClanContext } = require('./clan-context');
const { runWithClanContext } = require('../utils/tenant-scope');

const AUTH_MESSAGES = {
    missing: 'Truy cập bị từ chối. Vui lòng đăng nhập.',
    invalid: 'Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.',
    missingUser: 'Tài khoản không còn tồn tại. Vui lòng đăng nhập lại.',
    denied: 'Tài khoản này chưa được cấp quyền xem gia phả.'
};

const extractBearerToken = authorization => {
    if (typeof authorization !== 'string') return '';
    return authorization.trim().replace(/^(?:Bearer\s+)+/i, '').trim();
};

const isValidUserId = id => /^[a-f\d]{24}$/i.test(String(id || ''));

const auth = async (req, res, next) => {
    const token = extractBearerToken(req.header('Authorization'));
    if (!token) return res.status(401).json({ message: AUTH_MESSAGES.missing });

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        if (!isValidUserId(decoded.id)) {
            return res.status(401).json({ message: AUTH_MESSAGES.invalid });
        }

        const user = await User.findById(decoded.id);
        if (!user) return res.status(401).json({ message: AUTH_MESSAGES.missingUser });

        // Super Admin is platform-scoped and must not depend on a clan membership.
        const isSuperAdmin = user.platformRole === 'super_admin';
        if (!isSuperAdmin && !canViewGenealogy(user)) {
            const hasActiveMembership = await ClanMembership.exists({
                userId: user._id,
                status: 'active'
            });
            if (!hasActiveMembership) {
                return res.status(403).json({ message: AUTH_MESSAGES.denied });
            }
        }

        const permissions = getPermissions(user);
        req.user = {
            id: String(user._id),
            username: user.username,
            platformRole: user.platformRole || 'user',
            ...permissions
        };
        return next();
    } catch (error) {
        if (['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)) {
            return res.status(401).json({
                message: error.name === 'TokenExpiredError'
                    ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
                    : AUTH_MESSAGES.invalid
            });
        }

        console.error('Lỗi xác thực tài khoản:', error);
        return res.status(500).json({ message: 'Không thể xác thực tài khoản.' });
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
module.exports.extractBearerToken = extractBearerToken;
module.exports.isValidUserId = isValidUserId;

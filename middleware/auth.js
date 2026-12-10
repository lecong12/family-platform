const jwt = require('jsonwebtoken');
const JWT_SECRET = require('../utils/jwt-secret');
const User = require('../models/User');
const ClanMembership = require('../models/ClanMembership');
const { getPermissions } = require('../utils/permissions');
const { canViewGenealogy } = require('../utils/access-policy');
const { requireClanContext } = require('./clan-context');
const { runWithClanContext } = require('../utils/tenant-scope');

const extractBearerToken = authorization => {
    if (typeof authorization !== 'string') return '';
    return authorization.trim().replace(/^(?:Bearer\s+)+/i, '').trim();
};
const isValidUserId = id => /^[a-f\d]{24}$/i.test(String(id || ''));

const auth = async (req, res, next) => {
    const token = extractBearerToken(req.header('Authorization'));
    if (!token) return res.status(401).json({ message: 'Vui lòng đăng nhập.' });

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        if (!isValidUserId(decoded.id)) return res.status(401).json({ message: 'Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.' });

        const user = await User.findById(decoded.id);
        if (!user) return res.status(401).json({ message: 'Tài khoản không còn tồn tại. Vui lòng đăng nhập lại.' });

        const isSuperAdmin = user.platformRole === 'super_admin';
        // Permit only the authenticated workspace bootstrap endpoints to run
        // before a first clan membership exists. All genealogy APIs remain gated.
        const isPlatformWorkspaceBootstrap = req.baseUrl === '/api/platform'
            && req.path === '/me/clans'
            && ['GET', 'POST'].includes(req.method);
        if (!isSuperAdmin && !canViewGenealogy(user) && !isPlatformWorkspaceBootstrap) {
            const hasActiveMembership = await ClanMembership.exists({ userId: user._id, status: 'active' });
            if (!hasActiveMembership) return res.status(403).json({ message: 'Tài khoản chưa được cấp quyền vào dòng họ nào.' });
        }

        const permissions = getPermissions(user);
        req.user = {
            id: String(user._id),
            username: user.username,
            displayName: user.displayName || '',
            email: user.email || '',
            platformRole: user.platformRole || 'user',
            clanId: decoded.clanId ? String(decoded.clanId) : null,
            membershipRole: decoded.membershipRole || null,
            ...permissions
        };
        return next();
    } catch (error) {
        if (['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)) {
            return res.status(401).json({
                message: error.name === 'TokenExpiredError'
                    ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
                    : 'Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.'
            });
        }
        console.error('Authentication middleware failed:', error);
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

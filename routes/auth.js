const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const auth = require('../middleware/auth');
const { BRANCHES, getPermissions } = require('../utils/permissions');
const { canViewGenealogy } = require('../utils/access-policy');
const { generatePassword, isValidPassword } = require('../utils/password');

const JWT_SECRET = require('../utils/jwt-secret');
const VALID_ROLES = ['viewer', 'admin', 'owner'];

router.post('/register', (req, res) => {
    res.status(403).json({
        message: 'Đăng ký công khai đã tắt. Vui lòng liên hệ quản trị viên để được cấp tài khoản.'
    });
});

// Route: POST /api/auth/login
router.post('/login', async (req, res) => {
    const username = typeof req.body?.username === 'string'
        ? req.body.username.trim()
        : '';
    const password = typeof req.body?.password === 'string'
        ? req.body.password
        : '';

    if (!username || !password) {
        return res.status(400).json({ message: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.' });
    }

    try {
        // Usernames are case-sensitive by default; trimming avoids accidental whitespace mismatch.
        const user = await User.findOne({ username });
        if (!user) {
            return res.status(401).json({ message: 'Sai tên đăng nhập hoặc mật khẩu.' });
        }

        let isMatch = false;
        const storedPassword = String(user.password || '');
        const looksLikeBcryptHash = /^\$2[aby]\$\d{2}\$/.test(storedPassword);

        if (looksLikeBcryptHash) {
            isMatch = await bcrypt.compare(password, storedPassword);
        } else if (storedPassword && storedPassword === password) {
            // One-time migration for legacy plaintext passwords.
            user.password = await bcrypt.hash(password, 10);
            await user.save();
            isMatch = true;
        }

        if (!isMatch) {
            return res.status(401).json({ message: 'Sai tên đăng nhập hoặc mật khẩu.' });
        }

        const permissions = getPermissions(user);
        const platformRole = user.platformRole || 'user';
        const isSuperAdmin = platformRole === 'super_admin';

        // Platform administrators authenticate to the platform independently of clan membership.
        if (!isSuperAdmin && !canViewGenealogy(user)) {
            const ClanMembership = require('../models/ClanMembership');
            const hasActiveMembership = await ClanMembership.exists({
                userId: user._id,
                status: 'active'
            });
            if (!hasActiveMembership) {
                return res.status(403).json({
                    message: 'Tài khoản chưa được cấp quyền truy cập dòng họ. Vui lòng liên hệ quản trị viên.'
                });
            }
        }

        const { role, inputBranch } = permissions;
        const token = jwt.sign({
            username: user.username,
            id: String(user._id),
            role: isSuperAdmin ? 'owner' : role,
            inputBranch: isSuperAdmin ? null : inputBranch,
            platformRole
        }, JWT_SECRET, { expiresIn: '30d' });

        return res.json({
            message: 'Đăng nhập thành công',
            token,
            role: isSuperAdmin ? 'owner' : role,
            username: user.username,
            user: {
                id: String(user._id),
                username: user.username,
                role: isSuperAdmin ? 'owner' : role,
                inputBranch: isSuperAdmin ? null : inputBranch,
                platformRole
            },
            platformRole,
            landingPath: isSuperAdmin ? '/platform.html' : '/'
        });
    } catch (err) {
        console.error('Lỗi đăng nhập:', err);
        return res.status(500).json({
            message: 'Không thể đăng nhập lúc này. Vui lòng thử lại sau.'
        });
    }
});

// --- CÁC API QUẢN LÝ TÀI KHOẢN (Dành cho Owner/Admin) ---

// Middleware kiểm tra quyền Admin/Owner
const adminOnly = (req, res, next) => {
    if (req.user && (req.user.role === 'admin' || req.user.role === 'owner')) {
        next();
    } else {
        res.status(403).json({ success: false, message: 'Bạn không có quyền thực hiện hành động này.' });
    }
};

// 1. Lấy danh sách tài khoản
router.get('/users', auth, adminOnly, async (req, res) => {
    try {
        const users = await User.aggregate([
            { $addFields: { _adminFirst: { $cond: [{ $eq: ['$username', 'admin'] }, 0, 1] } } },
            { $sort: { _adminFirst: 1, _id: -1 } },
            { $project: { password: 0, _adminFirst: 0 } }
        ]);
        const normalizedUsers = users.map(user => {
            const permissions = getPermissions(user);
            return {
                _id: user._id,
                username: user.username,
                accessApproved: user.accessApproved === true,
                ...permissions
            };
        });
        res.json({ success: true, users: normalizedUsers });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 2. Tạo tài khoản mới từ Web
router.post('/users', auth, adminOnly, async (req, res) => {
    try {
        const { username, role, inputBranch } = req.body;
        if (!username) {
            return res.status(400).json({ success: false, message: 'Vui lòng nhập tên đăng nhập.' });
        }
        const assignedRole = role || 'viewer';
        if (!VALID_ROLES.includes(assignedRole)) {
            return res.status(400).json({ success: false, message: 'Vai trò không hợp lệ.' });
        }
        if (inputBranch && !BRANCHES.includes(String(inputBranch))) {
            return res.status(400).json({ success: false, message: 'Quyền nhập liệu theo phái không hợp lệ.' });
        }
        if ((assignedRole === 'admin' || assignedRole === 'owner') && req.user.role !== 'owner') {
            return res.status(403).json({ success: false, message: 'Chỉ Chủ sở hữu mới có quyền tạo tài khoản Quản trị viên hoặc Chủ sở hữu.' });
        }

        const normalizedUsername = String(username).trim();
        if (!normalizedUsername) {
            return res.status(400).json({ success: false, message: 'Tên đăng nhập không hợp lệ.' });
        }
        const existing = await User.findOne({ username: normalizedUsername });
        if (existing) return res.status(400).json({ success: false, message: 'Tên đăng nhập đã tồn tại.' });

        const generatedPassword = generatePassword();
        const hashedPassword = await bcrypt.hash(generatedPassword, 10);
        const newUser = new User({
            username: normalizedUsername,
            password: hashedPassword,
            role: assignedRole,
            inputBranch: assignedRole === 'viewer' && inputBranch ? String(inputBranch) : null,
            accessApproved: true
        });
        await newUser.save();

        res.json({
            success: true,
            message: 'Tạo tài khoản thành công!',
            user: { username: normalizedUsername, role: assignedRole, inputBranch: newUser.inputBranch },
            generatedPassword
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 3. Cập nhật tài khoản (Sửa vai trò, mật khẩu)
const resetManagedUserPassword = async (req, res) => {
    try {
        const userToUpdate = await User.findById(req.params.id);
        if (!userToUpdate) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản.' });
        }
        if ((getPermissions(userToUpdate).role === 'admin' || getPermissions(userToUpdate).role === 'owner') &&
            req.user.role !== 'owner') {
            return res.status(403).json({ success: false, message: 'Chỉ Chủ sở hữu mới có quyền đổi mật khẩu tài khoản Quản trị viên hoặc Chủ sở hữu.' });
        }

        const generatedPassword = generatePassword();
        userToUpdate.password = await bcrypt.hash(generatedPassword, 10);
        await userToUpdate.save();

        return res.json({
            success: true,
            message: 'Đã tạo mật khẩu mới. Hãy lưu lại vì mật khẩu này chỉ hiển thị một lần.',
            generatedPassword
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
    }
};

router.post('/users/:id/password', auth, adminOnly, resetManagedUserPassword);
router.put('/users/:id/password', auth, adminOnly, resetManagedUserPassword);

router.put('/users/:id', auth, adminOnly, async (req, res) => {
    try {
        const { password, role, inputBranch, resetPassword, accessApproved } = req.body;
        if (accessApproved !== undefined && typeof accessApproved !== 'boolean') {
            return res.status(400).json({ success: false, message: 'Trạng thái cấp quyền xem không hợp lệ.' });
        }
        if (resetPassword !== undefined && typeof resetPassword !== 'boolean') {
            return res.status(400).json({ success: false, message: 'Yêu cầu tạo mật khẩu mới không hợp lệ.' });
        }
        if (resetPassword && password) {
            return res.status(400).json({ success: false, message: 'Chỉ được chọn tạo mật khẩu tự động hoặc nhập mật khẩu.' });
        }
        if (password !== undefined && password !== null && password !== '' && !isValidPassword(password)) {
            return res.status(400).json({ success: false, message: 'Mật khẩu phải có ít nhất 6 ký tự.' });
        }
        const userToUpdate = await User.findById(req.params.id);

        if (!userToUpdate) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản.' });
        }
        if (role !== undefined && !VALID_ROLES.includes(role)) {
            return res.status(400).json({ success: false, message: 'Vai trò không hợp lệ.' });
        }
        if ((role === 'admin' || role === 'owner') && req.user.role !== 'owner') {
            return res.status(403).json({ success: false, message: 'Chỉ Chủ sở hữu mới có quyền gán vai trò Quản trị viên hoặc Chủ sở hữu.' });
        }
        if (inputBranch !== undefined && inputBranch !== null && inputBranch !== '' && !BRANCHES.includes(String(inputBranch))) {
            return res.status(400).json({ success: false, message: 'Quyền nhập liệu theo phái không hợp lệ.' });
        }

        if (req.user.id === req.params.id && role && userToUpdate.role !== role) {
            return res.status(400).json({ success: false, message: 'Không thể tự thay đổi vai trò của chính mình.' });
        }

        if ((userToUpdate.role === 'admin' || userToUpdate.role === 'owner') && req.user.role !== 'owner') {
            return res.status(403).json({ success: false, message: 'Chỉ Chủ sở hữu (Owner) mới có quyền sửa tài khoản Quản trị viên.' });
        }

        if (role) {
            if (role === 'owner' && req.user.role !== 'owner') {
                return res.status(403).json({ success: false, message: 'Bạn không có quyền gán vai trò Chủ sở hữu.' });
            }
            userToUpdate.role = role;
            if (role === 'admin' || role === 'owner') userToUpdate.inputBranch = null;
        }

        if (accessApproved !== undefined) userToUpdate.accessApproved = accessApproved;
        if (inputBranch !== undefined && userToUpdate.role !== 'admin' && userToUpdate.role !== 'owner') {
            userToUpdate.inputBranch = inputBranch ? String(inputBranch) : null;
            if (/^branch_[1-4]$/.test(userToUpdate.role)) userToUpdate.role = 'viewer';
        }

        let generatedPassword;
        if (resetPassword) {
            generatedPassword = generatePassword();
            userToUpdate.password = await bcrypt.hash(generatedPassword, 10);
        } else if (password && password.trim() !== '') {
            userToUpdate.password = await bcrypt.hash(password, 10);
        }

        await userToUpdate.save();
        res.json({
            success: true,
            message: resetPassword
                ? 'Đã tạo mật khẩu mới. Hãy lưu lại vì mật khẩu này chỉ hiển thị một lần.'
                : 'Cập nhật tài khoản thành công!',
            ...(generatedPassword ? { generatedPassword } : {})
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 3. Xóa tài khoản
router.delete('/users/:id', auth, adminOnly, async (req, res) => {
    try {
        if (req.user.id === req.params.id) {
            return res.status(400).json({ success: false, message: 'Không thể tự xóa tài khoản của mình.' });
        }

        const userToDelete = await User.findById(req.params.id);
        if (!userToDelete) return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản.' });

        const targetRole = getPermissions(userToDelete).role;
        if (targetRole === 'owner' && req.user.role !== 'owner') {
            return res.status(403).json({ success: false, message: 'Chỉ Chủ sở hữu (Owner) mới có quyền xóa tài khoản Owner.' });
        }

        if (targetRole === 'owner') {
            const ownerCount = await User.countDocuments({ role: 'owner' });
            if (ownerCount <= 1) {
                return res.status(400).json({ success: false, message: 'Không thể xóa tài khoản Owner cuối cùng.' });
            }
        }

        await User.findByIdAndDelete(req.params.id);
        res.json({ success: true, message: 'Đã xóa tài khoản.' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

module.exports = router;

const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs'); // Thêm thư viện để kiểm tra mật khẩu mã hóa
const User = require('../models/User'); // Import model User
const auth = require('../middleware/auth'); // Import middleware xác thực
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
    const { username, password } = req.body;

    try {
        const user = await User.findOne({ username });
        
        if (!user) {
            return res.status(401).json({ message: 'Sai tên đăng nhập hoặc mật khẩu' });
        }

        let isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch && user.password === password) {
            isMatch = true;
            user.password = await bcrypt.hash(password, 10);
            await user.save();
        }

        if (!isMatch) {
            return res.status(401).json({ message: 'Sai tên đăng nhập hoặc mật khẩu' });
        }

        const permissions = getPermissions(user);
        if (!canViewGenealogy(user)) {
            return res.status(403).json({
                message: 'Tài khoản chưa được quản trị viên cấp quyền xem gia phả.'
            });
        }

        // QUAN TRỌNG: Thêm 'role' vào payload của Token để middleware adminOnly hoạt động
        const { role, inputBranch } = permissions;
        const platformRole = user.platformRole || 'user';
        const token = jwt.sign({ username: user.username, id: user._id, role, inputBranch, platformRole }, JWT_SECRET, { expiresIn: '30d' });
        res.json({
            message: 'Đăng nhập thành công',
            token,
            role,
            username: user.username,
            user: { id: user._id, username: user.username, role, inputBranch, platformRole },
            platformRole,
            landingPath: platformRole === 'super_admin' ? '/platform.html' : '/'
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Lỗi server khi đăng nhập' });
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
        // Ưu tiên tài khoản admin lên đầu, các tài khoản còn lại theo thứ tự tạo mới đến cũ.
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

        const existing = await User.findOne({ username });
        if (existing) return res.status(400).json({ success: false, message: 'Tên đăng nhập đã tồn tại.' });

        const generatedPassword = generatePassword();
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(generatedPassword, salt);

        const newUser = new User({ 
            username, 
            password: hashedPassword, 
            role: assignedRole,
            inputBranch: assignedRole === 'viewer' && inputBranch ? String(inputBranch) : null,
            accessApproved: true
        });
        await newUser.save();

        res.json({
            success: true,
            message: 'Tạo tài khoản thành công!',
            user: { username, role: assignedRole, inputBranch: newUser.inputBranch },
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

        // --- Các quy tắc bảo mật ---
        // 1. Không cho phép tự sửa vai trò của chính mình
        if (req.user.id === req.params.id && role && userToUpdate.role !== role) {
            return res.status(400).json({ success: false, message: 'Không thể tự thay đổi vai trò của chính mình.' });
        }
        
        // 2. Chỉ 'owner' mới có quyền sửa tài khoản 'admin' hoặc 'owner' khác
        if ((userToUpdate.role === 'admin' || userToUpdate.role === 'owner') && req.user.role !== 'owner') {
            return res.status(403).json({ success: false, message: 'Chỉ Chủ sở hữu (Owner) mới có quyền sửa tài khoản Quản trị viên.' });
        }

        // Cập nhật vai trò (nếu có)
        if (role) {
            // Không cho phép gán quyền 'owner' qua API, trừ khi người thực hiện là 'owner'
            if (role === 'owner' && req.user.role !== 'owner') {
                 return res.status(403).json({ success: false, message: 'Bạn không có quyền gán vai trò Chủ sở hữu.' });
            }
            userToUpdate.role = role;
            if (role === 'admin' || role === 'owner') userToUpdate.inputBranch = null;
        }

        if (accessApproved !== undefined) {
            userToUpdate.accessApproved = accessApproved;
        }

        if (inputBranch !== undefined && userToUpdate.role !== 'admin' && userToUpdate.role !== 'owner') {
            userToUpdate.inputBranch = inputBranch ? String(inputBranch) : null;
            if (/^branch_[1-4]$/.test(userToUpdate.role)) userToUpdate.role = 'viewer';
        }

        let generatedPassword;
        if (resetPassword) {
            generatedPassword = generatePassword();
            userToUpdate.password = await bcrypt.hash(generatedPassword, 10);
        } else if (password && password.trim() !== '') {
            const salt = await bcrypt.genSalt(10);
            userToUpdate.password = await bcrypt.hash(password, salt);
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
        // Không cho phép tự xóa chính mình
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

require('dotenv').config();
const mongoose = require('mongoose');
const User = require('./models/User');
const bcrypt = require('bcryptjs');
const { generatePassword } = require('./utils/password');
const { connectDB } = require('./utils/database');

async function createAccounts() {
    try {
        await connectDB();
        console.log('✅ Đã kết nối tới MongoDB Atlas (family_platform_db).');

        const accounts = [
            { username: 'admin', role: 'owner', label: 'QUẢN TRỊ VIÊN' },
            { username: 'khach', role: 'viewer', label: 'NGƯỜI XEM (KHÁCH)' },
            { username: 'p1', role: 'branch_1', label: 'QUẢN TRỊ PHÁI NHẤT' },
            { username: 'p2', role: 'branch_2', label: 'QUẢN TRỊ PHÁI NHÌ' },
            { username: 'p3', role: 'branch_3', label: 'QUẢN TRỊ PHÁI BA' },
            { username: 'p4', role: 'branch_4', label: 'QUẢN TRỊ PHÁI 4' },
            { username: 'conchau', role: 'viewer', label: 'THÀNH VIÊN (CON CHÁU)' }
        ];

        for (const acc of accounts) {
            const users = await User.find({ username: acc.username });

            if (users.length > 0) {
                const user = users[0];

                if (users.length > 1) {
                    console.warn(`⚠️ CẢNH BÁO: Có nhiều tài khoản trùng tên "${acc.username}". Đang cập nhật ID: ${user._id}`);
                }

                console.log(`🔄 Đang cập nhật vai trò tài khoản "${acc.username}" thành [${acc.role}]...`);
                user.role = acc.role;
                await user.save();
                console.log(`✅ ${acc.label}: Cập nhật vai trò thành công; giữ nguyên mật khẩu hiện tại.`);
            } else {
                console.log(`🆕 Đang tạo mới tài khoản "${acc.username}"...`);
                const generatedPassword = generatePassword();
                const hashedPassword = await bcrypt.hash(generatedPassword, 10);
                const newUser = new User({
                    username: acc.username,
                    password: hashedPassword,
                    role: acc.role
                });
                await newUser.save();
                console.log(`✅ ${acc.label}: Tạo mới thành công! (User: ${acc.username} / Pass mới: ${generatedPassword})`);
            }
        }
    } catch (error) {
        console.error('Lỗi:', error.message);
        process.exitCode = 1;
    } finally {
        if (mongoose.connection.readyState !== 0) {
            await mongoose.disconnect();
        }
    }
}

createAccounts();

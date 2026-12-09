const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true, trim: true },
    platformRole: { type: String, enum: ['user', 'super_admin'], default: 'user', index: true },
    password: { type: String, required: true }, // Lưu ý: Thực tế nên mã hóa password (bcrypt)
    role: { type: String, enum: ['viewer', 'admin', 'owner', 'branch_1', 'branch_2', 'branch_3', 'branch_4'], default: 'viewer' },
    inputBranch: { type: String, enum: ['1', '2', '3', '4', null], default: null },
    accessApproved: { type: Boolean, default: false }
});


// --- QUAN TRỌNG: Xóa model cũ để nạp lại Schema mới ---
if (mongoose.models && mongoose.models.User) delete mongoose.models.User;
module.exports = mongoose.model('User', userSchema);
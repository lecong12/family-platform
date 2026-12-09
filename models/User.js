const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true, trim: true },
    email: { type: String, trim: true, lowercase: true, sparse: true, unique: true, index: true },
    googleSubject: { type: String, sparse: true, unique: true, index: true },
    displayName: { type: String, trim: true, maxlength: 160, default: '' },
    avatarUrl: { type: String, trim: true, default: '' },
    googleLoginCodeHash: { type: String, select: false },
    googleLoginCodeExpiresAt: { type: Date, select: false },
    googleLinkCodeHash: { type: String, select: false },
    googleLinkCodeExpiresAt: { type: Date, select: false },
    pendingGoogleSubject: { type: String, select: false },
    pendingGoogleEmail: { type: String, select: false },
    authProvider: { type: String, enum: ['password', 'google'], default: 'password', index: true },
    platformRole: { type: String, enum: ['user', 'super_admin'], default: 'user', index: true },
    password: { type: String, required: true },
    role: { type: String, enum: ['viewer', 'admin', 'owner', 'branch_1', 'branch_2', 'branch_3', 'branch_4'], default: 'viewer' },
    inputBranch: { type: String, enum: ['1', '2', '3', '4', null], default: null },
    accessApproved: { type: Boolean, default: false }
}, { timestamps: true });

module.exports = mongoose.models.User || mongoose.model('User', userSchema);

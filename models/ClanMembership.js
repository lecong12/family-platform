const mongoose = require('mongoose');

const clanMembershipSchema = new mongoose.Schema({
    clanId: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    role: { type: String, enum: ['clan_owner', 'editor', 'viewer'], default: 'viewer', required: true },
    inputBranch: { type: String, enum: ['1', '2', '3', '4', null], default: null },
    status: { type: String, enum: ['invited', 'active', 'suspended'], default: 'invited', index: true },
    invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    joinedAt: { type: Date, default: null }
}, { timestamps: true });

clanMembershipSchema.index({ clanId: 1, userId: 1 }, { unique: true });
clanMembershipSchema.index({ userId: 1, status: 1 });
module.exports = mongoose.models.ClanMembership || mongoose.model('ClanMembership', clanMembershipSchema);

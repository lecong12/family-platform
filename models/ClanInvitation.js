const mongoose = require('mongoose');

const clanInvitationSchema = new mongoose.Schema({
  clanId: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', required: true, index: true },
  email: { type: String, required: true, lowercase: true, trim: true, index: true },
  role: { type: String, enum: ['editor', 'viewer'], required: true, default: 'viewer' },
  inputBranch: { type: String, enum: ['1', '2', '3', '4', null], default: null },
  tokenHash: { type: String, required: true, unique: true, select: false },
  status: { type: String, enum: ['pending', 'accepted', 'revoked', 'expired'], default: 'pending', index: true },
  invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  expiresAt: { type: Date, required: true, index: true },
  acceptedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  acceptedAt: { type: Date, default: null }
}, { timestamps: true });

clanInvitationSchema.index({ clanId: 1, email: 1, status: 1 });
module.exports = mongoose.models.ClanInvitation || mongoose.model('ClanInvitation', clanInvitationSchema);

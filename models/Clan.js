const mongoose = require('mongoose');

const googleSheetsSchema = new mongoose.Schema({
    enabled: { type: Boolean, default: false },
    spreadsheetId: { type: String, default: '' },
    lastSyncAt: { type: Date, default: null },
    lastSyncStatus: { type: String, enum: ['idle', 'success', 'error'], default: 'idle' },
    lastSyncMessage: { type: String, default: '' }
}, { _id: false });

const clanSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true, maxlength: 160 },
    slug: { type: String, required: true, trim: true, lowercase: true, unique: true, match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/ },
    description: { type: String, default: '', maxlength: 2000 },
    status: { type: String, enum: ['pending', 'active', 'suspended', 'archived'], default: 'pending', index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    googleSheets: { type: googleSheetsSchema, default: () => ({}) }
}, { timestamps: true });

clanSchema.index({ status: 1, name: 1 });
module.exports = mongoose.models.Clan || mongoose.model('Clan', clanSchema);

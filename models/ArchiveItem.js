const mongoose = require('mongoose');
const { tenantPlugin } = require('../utils/tenant-scope');

const archiveItemSchema = new mongoose.Schema({
    clanId: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', default: null, index: true },
    short_id: { type: String, required: true, uppercase: true, minlength: 4, maxlength: 4 },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, default: '', trim: true, maxlength: 3000 },
    category: {
        type: String,
        enum: ['ancient_record', 'decree', 'photo', 'video', 'document', 'other'],
        default: 'other'
    },
    period: { type: String, default: '', trim: true, maxlength: 120 },
    generation: { type: String, default: '', trim: true, maxlength: 80 },
    branch: { type: String, default: '', trim: true, maxlength: 80 },
    member_id: { type: String, default: '', trim: true },
    file_url: { type: String, required: true },
    file_name: { type: String, required: true },
    file_type: { type: String, required: true },
    file_size: { type: Number, required: true },
    cloudinary_public_id: { type: String, required: true },
    cloudinary_resource_type: { type: String, required: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    created_at: { type: Date, default: Date.now },
    updated_at: { type: Date, default: Date.now }
}, { collection: 'archive_items', timestamps: false });

archiveItemSchema.index({ clanId: 1, short_id: 1 }, { unique: true, partialFilterExpression: { clanId: { $type: 'objectId' } } });
archiveItemSchema.plugin(tenantPlugin);
module.exports = mongoose.models.ArchiveItem
    || mongoose.model('ArchiveItem', archiveItemSchema);

const mongoose = require('mongoose');
const { tenantPlugin } = require('../utils/tenant-scope');

const contributionRequestSchema = new mongoose.Schema({
    clanId: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', default: null, index: true },
    request_type: {
        type: String,
        enum: ['edit', 'add', 'document', 'relationship'],
        default: 'edit',
        required: true
    },
    title: { type: String, required: true, trim: true },
    member_id: { type: String, default: '' },
    member_name: { type: String, default: '' },
    summary: { type: String, default: '' },
    reason: { type: String, default: '' },
    evidence: { type: String, default: '' },
    status: {
        type: String,
        enum: ['pending', 'under_review', 'approved', 'rejected', 'needs_info'],
        default: 'pending'
    },
    created_by: { type: String, required: true },
    created_by_name: { type: String, required: true },
    contributor_role: { type: String, default: 'viewer' },
    contributor_branch: { type: String, default: '' },
    contributor_name: { type: String, default: '' },
    reviewed_by: { type: String, default: '' },
    review_note: { type: String, default: '' },
    created_at: { type: Date, default: Date.now },
    updated_at: { type: Date, default: Date.now }
}, {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }
});

contributionRequestSchema.index({ clanId: 1, status: 1, created_at: -1 });
contributionRequestSchema.plugin(tenantPlugin);
module.exports = mongoose.models.ContributionRequest || mongoose.model('ContributionRequest', contributionRequestSchema);

const mongoose = require('mongoose');
const { tenantPlugin } = require('../utils/tenant-scope');

const memberSnapshotSchema = new mongoose.Schema({
    member_id: { type: String, required: true },
    before: { type: mongoose.Schema.Types.Mixed, default: null },
    after: { type: mongoose.Schema.Types.Mixed, default: null }
}, { _id: false });

const memberAuditSchema = new mongoose.Schema({
    clanId: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', default: null, index: true },
    action_type: {
        type: String,
        enum: ['create', 'update', 'delete', 'restore'],
        required: true,
        index: true
    },
    target_member_id: { type: String, required: true, index: true },
    target_member_name: { type: String, default: '' },
    summary: { type: String, default: '' },
    actor_id: { type: String, default: '', index: true },
    actor_name: { type: String, default: 'Không rõ' },
    actor_role: { type: String, default: 'viewer' },
    snapshots: { type: [memberSnapshotSchema], default: [] },
    restored_from: { type: mongoose.Schema.Types.ObjectId, ref: 'MemberAudit', default: null },
    restored_at: { type: Date, default: null },
    restored_by: { type: String, default: '' },
    created_at: { type: Date, default: Date.now, index: true }
}, {
    collection: 'member_audits',
    timestamps: false,
    minimize: false
});

memberAuditSchema.index({ clanId: 1, created_at: -1, _id: -1 });
memberAuditSchema.index({ clanId: 1, target_member_id: 1, created_at: -1 });
memberAuditSchema.index({ clanId: 1, 'snapshots.member_id': 1, created_at: -1 });
memberAuditSchema.index({ clanId: 1, actor_name: 1, created_at: -1 });

memberAuditSchema.plugin(tenantPlugin);
module.exports = mongoose.models.MemberAudit
    || mongoose.model('MemberAudit', memberAuditSchema);

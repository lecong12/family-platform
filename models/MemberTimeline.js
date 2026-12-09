const mongoose = require('mongoose');
const { tenantPlugin } = require('../utils/tenant-scope');

const memberTimelineSchema = new mongoose.Schema({
    clanId: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', default: null, index: true },
    member_id: { type: String, required: true, index: true },
    year: { type: Number, required: true, min: -3000, max: 9999 },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    body: { type: String, default: '', trim: true, maxlength: 2000 },
    sort_order: { type: Number, default: 0 },
    created_by: { type: String, default: '' },
    updated_by: { type: String, default: '' }
}, { timestamps: true, collection: 'member_timeline_milestones' });

memberTimelineSchema.index({ clanId: 1, member_id: 1, year: 1, sort_order: 1 });

memberTimelineSchema.plugin(tenantPlugin);
module.exports = mongoose.models.MemberTimeline
    || mongoose.model('MemberTimeline', memberTimelineSchema);

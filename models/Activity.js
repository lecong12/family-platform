const mongoose = require('mongoose');
const { tenantPlugin } = require('../utils/tenant-scope');
const activitySchema = new mongoose.Schema({
    clanId: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', default: null, index: true },
    actor_name: String,
    actor_role: String,
    action_type: { type: String, enum: ['create', 'update', 'delete'] },
    description: String,
    created_at: { type: Date, default: Date.now }
}, { collection: 'activities' });
activitySchema.index({ clanId:  1, created_at: -1 });
activitySchema.plugin(tenantPlugin);
module.exports = mongoose.models.Activity || mongoose.model('Activity', activitySchema);

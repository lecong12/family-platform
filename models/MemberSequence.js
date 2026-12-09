const mongoose = require('mongoose');
const { tenantPlugin } = require('../utils/tenant-scope');

const memberSequenceSchema = new mongoose.Schema({
    clanId: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', default: null },
    key: { type: String, required: true, trim: true },
    value: { type: Number, required: true, default: 0 }
}, { collection: 'member_sequences' });

memberSequenceSchema.index({ clanId: 1, key: 1 }, { unique: true, partialFilterExpression: { clanId: { $type: 'objectId' } } });
memberSequenceSchema.plugin(tenantPlugin);
module.exports = mongoose.models.MemberSequence
    || mongoose.model('MemberSequence', memberSequenceSchema);

const mongoose = require('mongoose');
const { tenantPlugin } = require('../utils/tenant-scope');

const clanBookContentSchema = new mongoose.Schema({
    clanId: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', default: null },
    preface: { type: String, default: '', maxlength: 6000 },
    history: { type: String, default: '', maxlength: 12000 },
    ngoai_pha: { type: String, default: '', maxlength: 12000 },
    phu_khao: { type: String, default: '', maxlength: 12000 },
    family_name: { type: String, default: '', maxlength: 100 },
    origin_place: { type: String, default: '', maxlength: 200 },
    ancestral_hall: { type: String, default: '', maxlength: 200 },
    ancestor_anniversary: { type: String, default: '', maxlength: 100 },
    chief_name: { type: String, default: '', maxlength: 160 },
    compilers: { type: String, default: '', maxlength: 500 },
    compiled_year: { type: String, default: '', maxlength: 12 },
    updated_at: { type: Date, default: Date.now },
    updated_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { collection: 'clan_book_contents', timestamps: false });

clanBookContentSchema.index({ clanId: 1 }, { unique: true, partialFilterExpression: { clanId: { $type: 'objectId' } } });
clanBookContentSchema.plugin(tenantPlugin);
module.exports = mongoose.models.ClanBookContent
    || mongoose.model('ClanBookContent', clanBookContentSchema);

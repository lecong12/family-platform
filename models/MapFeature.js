const mongoose = require('mongoose');
const { tenantPlugin } = require('../utils/tenant-scope');

const mapFeatureSchema = new mongoose.Schema({
    clanId: { type: mongoose.Schema.Types.ObjectId, ref: 'Clan', default: null, index: true },
    layer: { type: String, enum: ['grave', 'heritage'], required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    category: { type: String, default: '', trim: true, maxlength: 80 },
    description: { type: String, default: '', maxlength: 3000 },
    address: { type: String, default: '', maxlength: 500 },
    province: { type: String, default: '', maxlength: 120 },
    ward: { type: String, default: '', maxlength: 120 },
    hamlet: { type: String, default: '', maxlength: 180 }, province_code: { type: String, default: '', maxlength: 12 },
    ward_code: { type: String, default: '', maxlength: 12 }, location_precision: { type: String, enum: ['ward','exact',''], default: '' },
    latitude: { type: Number, min: -90, max: 90, default: null },
    longitude: { type: Number, min: -180, max: 180, default: null },
    member_ids: { type: [String], default: [] },
    image_url: { type: String, default: '', maxlength: 1000 },
    created_by: { type: String, default: '' },
    updated_by: { type: String, default: '' }
}, { timestamps: true });

mapFeatureSchema.index({ clanId: 1, layer: 1, province: 1 });
mapFeatureSchema.plugin(tenantPlugin);
module.exports = mongoose.models.MapFeature || mongoose.model('MapFeature', mapFeatureSchema);

const express = require('express');
const router = express.Router();
const MapFeature = require('../models/MapFeature');
const Member = require('../models/Member');
const auth = require('../middleware/auth');
const tenantAuth = auth.tenantAuth;
const { requireClanRole } = require('../middleware/clan-context');
const { canEditMember } = require('../utils/member-permissions');

const LAYERS = new Set(['grave', 'heritage']);
const text = (value, max = 500) => String(value == null ? '' : value).trim().slice(0, max);
const coordinate = value => {
    if (value === '' || value === null || value === undefined) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : NaN;
};
const validCoordinates = (lat, lng) =>
    (lat === null && lng === null) ||
    (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180);

async function validateFeatureMemberIds(ids) {
    const uniqueIds = [...new Set((Array.isArray(ids) ? ids : []).map(value => text(value, 32)).filter(Boolean))];
    if (!uniqueIds.length) return [];
    const found = await Member.find({ id: { $in: uniqueIds } }).select('id').lean();
    const foundIds = new Set(found.map(member => String(member.id)));
    const missing = uniqueIds.filter(id => !foundIds.has(id));
    if (missing.length) {
        const error = new Error('Một số thành viên gắn với vị trí không thuộc dòng họ đang chọn hoặc không tồn tại: ' + missing.join(', '));
        error.status = 400;
        throw error;
    }
    return uniqueIds;
}

router.get('/features', tenantAuth, async (req, res) => {
    try {
        const query = {};
        if (req.query.layer && LAYERS.has(String(req.query.layer))) query.layer = String(req.query.layer);
        const features = await MapFeature.find(query).sort({ layer: 1, title: 1 }).lean();
        res.json({ success: true, features });
    } catch (error) {
        console.error('Lỗi tải dữ liệu bản đồ:', error);
        res.status(500).json({ success: false, message: 'Không thể tải dữ liệu bản đồ.' });
    }
});

router.get('/members', tenantAuth, async (req, res) => {
    try {
        const members = await Member.find()
            .select('id full_name gender birth_date death_date is_live address latitude longitude gps_province gps_province_code gps_ward gps_ward_code gps_hamlet gps_precision generation branch image')
            .sort({ generation: 1, order: 1 }).lean();
        res.json({ success: true, members: members.map(member => ({
            id: String(member.id), full_name: member.full_name, gender: member.gender,
            is_live: member.is_live, address: member.address || '',
            latitude: Number.isFinite(member.latitude) ? member.latitude : null,
            longitude: Number.isFinite(member.longitude) ? member.longitude : null,
            gps_province:member.gps_province||'',gps_province_code:member.gps_province_code||'',gps_ward:member.gps_ward||'',gps_ward_code:member.gps_ward_code||'',gps_hamlet:member.gps_hamlet||'',gps_precision:member.gps_precision||'',
            generation: member.generation || null, branch: member.branch || '',
            image: member.image || ''
        })) });
    } catch (error) {
        console.error('Lỗi tải vị trí thành viên:', error);
        res.status(500).json({ success: false, message: 'Không thể tải vị trí thành viên.' });
    }
});

router.post('/members/:id/location', tenantAuth, async (req, res) => {
    try {
        const latitude = coordinate(req.body.latitude);
        const longitude = coordinate(req.body.longitude);
        if (!validCoordinates(latitude, longitude) || latitude === null || longitude === null) {
            return res.status(400).json({ success: false, message: 'Vui lòng nhập đủ tọa độ hợp lệ.' });
        }
        const member = await Member.findOne({ id: String(req.params.id) });
        if (!member) return res.status(404).json({ success: false, message: 'Không tìm thấy thành viên.' });
        if (!canEditMember(req.user, member)) {
            return res.status(403).json({ success: false, message: 'Bạn không có quyền sửa thành viên thuộc phái này.' });
        }
        member.latitude=latitude;member.longitude=longitude;member.gps_province=text(req.body.province,120);member.gps_province_code=text(req.body.province_code,12);member.gps_ward=text(req.body.ward,120);member.gps_ward_code=text(req.body.ward_code,12);member.gps_hamlet=text(req.body.hamlet,180);member.gps_precision=req.body.precision==='exact'?'exact':'ward';
        await member.save();
        res.json({ success: true, member_id: member.id, latitude, longitude });
    } catch (error) {
        console.error('Lỗi lưu vị trí thành viên:', error);
        res.status(500).json({ success: false, message: 'Không thể lưu vị trí thành viên.' });
    }
});

router.delete('/members/:id/location', tenantAuth, async (req, res) => {
    try {
        const member = await Member.findOne({ id: String(req.params.id) });
        if (!member) return res.status(404).json({ success: false, message: 'Không tìm thấy thành viên.' });
        if (!canEditMember(req.user, member)) {
            return res.status(403).json({ success: false, message: 'Bạn không có quyền sửa thành viên thuộc phái này.' });
        }
        member.latitude = null;
        member.longitude = null;
        await member.save();
        res.json({ success: true, member_id: member.id, latitude: null, longitude: null });
    } catch (error) {
        console.error('Lỗi xóa tọa độ thành viên:', error);
        res.status(500).json({ success: false, message: 'Không thể xóa tọa độ GPS.' });
    }
});

router.post('/features', tenantAuth, requireClanRole('clan_owner', 'editor'), async (req, res) => {
    try {
        const layer = String(req.body.layer || '');
        const title = text(req.body.title, 180);
        const latitude = coordinate(req.body.latitude);
        const longitude = coordinate(req.body.longitude);
        if (!LAYERS.has(layer) || !title) {
            return res.status(400).json({ success: false, message: 'Loại địa điểm hoặc tên chưa hợp lệ.' });
        }
        if (!validCoordinates(latitude, longitude)) {
            return res.status(400).json({ success: false, message: 'Tọa độ không hợp lệ.' });
        }
        const memberIds = await validateFeatureMemberIds(req.body.member_ids);
        const feature = await MapFeature.create({
            layer, title, category: text(req.body.category, 80),
            description: text(req.body.description, 3000), address: text(req.body.address, 500),
            province: text(req.body.province, 120), ward: text(req.body.ward, 120),
            hamlet:text(req.body.hamlet,180),province_code:text(req.body.province_code,12),ward_code:text(req.body.ward_code,12),location_precision:req.body.precision==='exact'?'exact':'ward',latitude,longitude,
            member_ids: memberIds.slice(0, 100),
            image_url: text(req.body.image_url, 1000),
            created_by: req.user?.username || '', updated_by: req.user?.username || ''
        });
        res.status(201).json({ success: true, feature });
    } catch (error) {
        console.error('Lỗi tạo địa điểm bản đồ:', error);
        res.status(500).json({ success: false, message: 'Không thể lưu địa điểm.' });
    }
});

router.put('/features/:id', tenantAuth, requireClanRole('clan_owner', 'editor'), async (req, res) => {
    try {
        const feature = await MapFeature.findById(req.params.id);
        if (!feature) return res.status(404).json({ success: false, message: 'Không tìm thấy địa điểm.' });
        const allowed = ['title', 'category', 'description', 'address', 'province', 'ward', 'hamlet', 'province_code', 'ward_code', 'location_precision', 'image_url'];
        for (const key of allowed) if (req.body[key] !== undefined) feature[key] = text(req.body[key], key === 'description' ? 3000 : key === 'title' ? 180 : 1000);
        if (req.body.latitude !== undefined) feature.latitude = coordinate(req.body.latitude);
        if (req.body.longitude !== undefined) feature.longitude = coordinate(req.body.longitude);
        if (!validCoordinates(feature.latitude, feature.longitude)) {
            return res.status(400).json({ success: false, message: 'Tọa độ không hợp lệ.' });
        }
        if (Array.isArray(req.body.member_ids)) feature.member_ids = (await validateFeatureMemberIds(req.body.member_ids)).slice(0, 100);
        feature.updated_by = req.user?.username || '';
        await feature.save();
        res.json({ success: true, feature });
    } catch (error) {
        console.error('Lỗi cập nhật địa điểm bản đồ:', error);
        res.status(500).json({ success: false, message: 'Không thể cập nhật địa điểm.' });
    }
});

router.delete('/features/:id', tenantAuth, requireClanRole('clan_owner', 'editor'), async (req, res) => {
    try {
        const deleted = await MapFeature.findByIdAndDelete(req.params.id);
        if (!deleted) return res.status(404).json({ success: false, message: 'Không tìm thấy địa điểm.' });
        res.json({ success: true });
    } catch (error) {
        console.error('Lỗi xóa địa điểm bản đồ:', error);
        res.status(500).json({ success: false, message: 'Không thể xóa địa điểm.' });
    }
});

router._test = { validateFeatureMemberIds };
module.exports = router;

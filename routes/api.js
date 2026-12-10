const express = require('express');
const router = express.Router();

// Public reference data: Vietnam's current province/ward directory.
// Proxy it through this origin so mobile browsers do not depend on a
// cross-origin request to the third-party data host.
let administrativeDivisionsCache = null;
let administrativeDivisionsCacheUntil = 0;
let administrativeDivisionsInFlight = null;
router.get('/administrative-divisions', async (req, res) => {
    res.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
    if (administrativeDivisionsCache && Date.now() < administrativeDivisionsCacheUntil) {
        return res.json(administrativeDivisionsCache);
    }
    if (!administrativeDivisionsInFlight) {
        administrativeDivisionsInFlight = axios.get(
            'https://api.openadmindata.org/api/v1/countries/vn.json',
            { timeout: 12000, headers: { Accept: 'application/json' } }
        ).then(response => {
            const payload = response.data;
            const provinces = payload?.data?.province;
            const wards = payload?.data?.ward;
            if (!Array.isArray(provinces) || !provinces.length || !Array.isArray(wards) || !wards.length) {
                throw new Error('Nguồn dữ liệu tỉnh/xã trả về cấu trúc không hợp lệ.');
            }
            administrativeDivisionsCache = payload;
            administrativeDivisionsCacheUntil = Date.now() + 60 * 60 * 1000;
            return payload;
        }).finally(() => {
            administrativeDivisionsInFlight = null;
        });
    }
    try {
        return res.json(await administrativeDivisionsInFlight);
    } catch (error) {
        console.error('Không tải được danh mục đơn vị hành chính:', error.message);
        return res.status(502).json({
            success: false,
            message: 'Máy chủ chưa tải được danh mục tỉnh/thành phố và xã/phường. Vui lòng thử lại.'
        });
    }
});
const Member = require('../models/Member');
const MemberTimeline = require('../models/MemberTimeline');
const { buildDerivedLifeEvents } = require('../utils/member-timeline');
const MemberAudit = require('../models/MemberAudit');
const { recordMemberAudit } = require('../utils/member-audit');
const ArchiveItem = require('../models/ArchiveItem');
const ClanBookContent = require('../models/ClanBookContent');
const DeploymentVersion = require('../models/DeploymentVersion');
const {
    emptyClanBookContent,
    normalizeClanBookContent
} = require('../utils/clan-book-content');
const {
    formatDeploymentVersion,
    getLatestProductionDeployment,
    getVercelDeployments,
    countSuccessfulDeploymentsSince,
    countObservedDeployments
} = require('../utils/vercel-deployment-version');
const {
    MEMBER_SHEET_ID_BOUNDARY,
    getMemberSheetName,
    isSpouseMember,
    getMemberSequenceFloor,
    findMemberSheetRows,
    orderMembersBySheetRows,
    classifyMembersBySheetIds
} = require('../utils/member-sheets');
const {
    getSpouseSequenceFloor,
    getNextAvailableMemberId,
    isValidSpouseMemberId
} = require('../utils/member-id');
const { syncArchiveItemsToSheet, ARCHIVE_SHEET_NAME } = require('../utils/archive-sheets');
const {
    buildMemberSheetHeaderMap,
    columnIndexToLetter,
    getMemberSheetValues,
    getMemberSheetFields,
    extendMemberSheetHeaders,
    findMemberRowsById
} = require('../utils/member-sheet-mapping');
const Post = require('../models/Post'); // Thêm Model Post
const ContributionRequest = require('../models/ContributionRequest');
const fs = require('fs');
const axios = require('axios');
const { exportToGEDCOM } = require('../utils/api');
const { normalizeImagePath } = require('../utils/image-path');
const { redactBase64ImagesInActivity: redactPostImageData } = require('../utils/post-image');
const { extractMemberImagePublicId } = require('../utils/cloudinary-member-image');
const {
    describeMemberImageChange,
    shortenMemberImageUrlsInDescription
} = require('../utils/member-activity');
const { validateGenealogy } = require('../utils/genealogy-validation');
const { toGenealogyDiagnosticsCsv } = require('../utils/genealogy-report');
const { hasMemberIdentity, validateReplacementMembers } = require('../utils/import-safety');
const { canEditMember, canCreateMember } = require('../utils/member-permissions');
const {
    answerGenealogyQuestion,
    getRelevantGenealogyMembers,
    isUnsupportedGenealogyAnswer
} = require('../utils/genealogy-assistant');
const { answerWithOpenAI } = require('../utils/openai-genealogy');
const { findRelationship } = require('../utils/genealogy-relationships');
const { previewMemberMerge } = require('../utils/member-merge');
const MapFeature = require('../models/MapFeature');
const { areBloodRelated } = require('../utils/blood-relationship');
const auth = require('../middleware/auth');
const tenantAuth = auth.tenantAuth;
const mapRouter = require('./map');
const { cloudinary } = require('../middleware/cloudinary');
const { waitUntil } = require('@vercel/functions');

// --- FIX: Safe Require cho csv-parse (Tránh sập server nếu thiếu thư viện) ---
let parse;
try {
    parse = require('csv-parse/sync').parse;
} catch (e) {
    console.warn('⚠️ CẢNH BÁO: Chưa cài đặt "csv-parse". Tính năng Import Google Sheets sẽ không hoạt động.');
}

// --- Safe Require cho googleapis ---
let google;
try {
    const googleApis = require('googleapis');
    google = googleApis.google;
} catch (e) {
    console.warn('⚠️ CẢNH BÁO: Chưa cài đặt "googleapis".');
}

const mongoose = require('mongoose');

console.log('✅ API Router đang khởi động...'); // Log kiểm tra phiên bản mới

// Nạp importers an toàn (nếu lỗi thì tính năng import file sẽ báo lỗi, nhưng web vẫn chạy)
let importCSV, importExcel, importGedcom, parseGedcom;
try {
    const importers = require('../utils/importers');
    importCSV = importers.importCSV;
    importExcel = importers.importExcel;
    importGedcom = importers.importGedcom;
    parseGedcom = importers.parseGedcom;
} catch (e) {
    console.error('❌ Lỗi nạp importers:', e.message);
    const dummyImporter = async () => { throw new Error('Module importers lỗi: ' + e.message); };
    importCSV = importExcel = importGedcom = dummyImporter;
    parseGedcom = dummyImporter;
}

// Xử lý riêng cho Middleware
let uploadMemberPhoto, uploadFile;
try {
    ({ uploadMemberPhoto, uploadFile } = require('../middleware/upload'));
} catch (e) {
    const passThroughUpload = { single: () => (req, res, next) => next() };
    uploadMemberPhoto = uploadFile = passThroughUpload;
    console.error('Lỗi upload:', e.message);
}

// --- Activity Model & Helper ---
const Activity = require('../models/Activity');
const VisitCounterSchema = new mongoose.Schema({
    _id: { type: String, default: 'site' },
    count: { type: Number, default: 0 }
}, { collection: 'visit_counters' });
const VisitCounter = mongoose.models.VisitCounter
    || mongoose.model('VisitCounter', VisitCounterSchema);

const logToDB = async (req, action, description) => {
    try {
        const actor_name = (req.user && req.user.username) ? req.user.username : 'Unknown';
        const actor_role = (req.user && req.user.role) ? req.user.role : 'viewer';
        const actorPhrase = `${actor_name} đã `;
        const actorPrefix = `${actor_name.toLocaleLowerCase('vi') === 'admin' ? 'Admin' : actor_name} đã `;
        const loggedDescription = description.toLocaleLowerCase('vi').startsWith(actorPhrase.toLocaleLowerCase('vi'))
            ? `${actorPrefix}${description.slice(actorPhrase.length)}`
            : `${actorPrefix}${description}`;
        await Activity.create({ actor_name, actor_role, action_type: action, description: loggedDescription });
    } catch (e) {
        console.error('Log Error:', e);
    }
};

const formatMemberDetails = async member => {
    const fields = [
        ['gender', 'giới tính'],
        ['birth_date', 'ngày sinh'],
        ['death_date', 'ngày mất âm lịch'],
        ['is_live', 'trạng thái'],
        ['fid', 'cha'],
        ['mid', 'mẹ'],
        ['pid', 'vợ/chồng'],
        ['generation', 'đời thứ'],
        ['order', 'thứ tự con'],
        ['branch', 'phái'],
        ['address', 'địa chỉ'],
        ['phone', 'số điện thoại'],
        ['job', 'nghề nghiệp'],
        ['note', 'ghi chú'],
        ['image', 'ảnh đại diện']
    ];
    const relationIds = fields
        .filter(([field]) => ['fid', 'mid', 'pid'].includes(field))
        .map(([field]) => member[field])
        .filter(value => value != null && String(value).trim() !== '')
        .map(String);
    let relationNames = new Map();
    if (relationIds.length > 0) {
        try {
            const relatedMembers = await Member.find({ id: { $in: relationIds } }).select('id full_name').lean();
            relationNames = new Map(relatedMembers.map(related => [String(related.id), related.full_name]));
        } catch (error) {
            console.error('Lỗi tra cứu quan hệ khi ghi lịch sử thành viên:', error);
        }
    }

    const values = fields.flatMap(([field, label]) => {
        const value = member[field];
        if (field === 'is_live') {
            const isLive = value === true || value === 1 || value === '1' || value === 'true';
            return [`${label}: ${isLive ? 'Còn sống' : 'Đã mất'}`];
        }
        if (field === 'image') {
            return value ? [`${label}: đã có ảnh`] : [];
        }
        if (['fid', 'mid', 'pid'].includes(field)) {
            if (value == null || String(value).trim() === '') return [];
            return [`${label}: ${relationNames.get(String(value)) || value}`];
        }
        if (value == null || String(value).trim() === '') return [];
        return [`${label}: ${String(value).trim()}`];
    });

    return values.length ? ` (${values.join('; ')})` : '';
};

const logMemberChanges = async (req, before, after) => {
    const fields = [
        ['full_name', 'họ tên'],
        ['gender', 'giới tính'],
        ['birth_date', 'ngày sinh'],
        ['death_date', 'ngày mất âm lịch'],
        ['is_live', 'trạng thái'],
        ['fid', 'cha'],
        ['mid', 'mẹ'],
        ['pid', 'vợ/chồng'],
        ['generation', 'đời thứ'],
        ['order', 'thứ tự con'],
        ['branch', 'phái'],
        ['address', 'địa chỉ'],
        ['phone', 'số điện thoại'],
        ['job', 'nghề nghiệp'],
        ['note', 'ghi chú'],
        ['image', 'ảnh đại diện']
    ];
    const normalize = (field, value) => {
        if (field === 'is_live') {
            return value === true || value === 1 || value === '1' || value === 'true';
        }
        return value == null ? '' : String(value).trim();
    };
    const changedFields = fields.filter(([field]) =>
        normalize(field, before[field]) !== normalize(field, after[field])
    );

    if (changedFields.length === 0) return;

    const relationIds = changedFields
        .filter(([field]) => ['fid', 'mid', 'pid'].includes(field))
        .flatMap(([field]) => [before[field], after[field]])
        .filter(value => value != null && String(value).trim() !== '')
        .map(String);
    let relationNames = new Map();
    if (relationIds.length > 0) {
        try {
            const relatedMembers = await Member.find({ id: { $in: relationIds } }).select('id full_name').lean();
            relationNames = new Map(relatedMembers.map(member => [String(member.id), member.full_name]));
        } catch (error) {
            console.error('Lỗi tra cứu tên thành viên khi ghi lịch sử:', error);
        }
    }

    const memberName = before.full_name || after.full_name || 'Không rõ';
    const displayValue = (field, value) => {
        if (field === 'is_live') return normalize(field, value) ? 'Còn sống' : 'Đã mất';
        if (['fid', 'mid', 'pid'].includes(field)) {
            if (value == null || String(value).trim() === '') return 'chưa có';
            return relationNames.get(String(value)) || String(value);
        }
        const normalized = normalize(field, value);
        return normalized === '' ? 'chưa có' : normalized;
    };

    const changes = changedFields.map(([field, label]) => {
        const oldValue = before[field];
        const newValue = after[field];
        if (field === 'image') {
            return describeMemberImageChange(oldValue, newValue);
        }
        if (field === 'full_name') {
            return `đổi họ tên thành ${displayValue(field, newValue)}`;
        }
        if (field === 'gender') {
            return `đổi giới tính từ ${displayValue(field, oldValue)} sang ${displayValue(field, newValue)}`;
        }
        return `đổi ${label} từ ${displayValue(field, oldValue)} thành ${displayValue(field, newValue)}`;
    });

    const changeSummary = changes.length === 1
        ? changes[0]
        : `${changes.slice(0, -1).join(', ')} và ${changes[changes.length - 1]}`;
    await logToDB(req, 'update', `chỉnh sửa thông tin thành viên ${memberName}: ${changeSummary}`);
};

const scheduleMemberChangeLog = (req, before, after) => {
    if (process.env.VERCEL) {
        try {
            waitUntil(logMemberChanges(req, before, after).catch(error => {
                console.error('Lỗi ghi lịch sử chỉnh sửa thành viên:', error);
            }));
            return;
        } catch (error) {
            console.error('Không thể đưa lịch sử chỉnh sửa vào tác vụ nền:', error);
        }
    }
    return logMemberChanges(req, before, after);
};

// --- Middleware phân quyền Admin ---
const adminOnly = (req, res, next) => {
    if (req.user && (req.user.role === 'admin' || req.user.role === 'owner')) {
        next(); 
    } else {
        res.status(403).json({ success: false, message: 'Bạn không có quyền thực hiện hành động này.' });
    }
};

router.get('/clan-book-content', tenantAuth, async (req, res) => {
    try {
        const savedContent = await ClanBookContent.findOne({})
            .populate('updated_by', 'username')
            .lean();
        const content = emptyClanBookContent();
        Object.keys(content).forEach(field => {
            content[field] = savedContent?.[field] || '';
        });
        content.updated_at = savedContent?.updated_at || null;
        content.updated_by = savedContent?.updated_by?.username || '';
        res.json({
            success: true,
            content
        });
    } catch (error) {
        console.error('Lỗi tải nội dung sổ gia phả:', error);
        res.status(500).json({ success: false, message: 'Không thể tải nội dung sổ gia phả.' });
    }
});

router.put('/clan-book-content', tenantAuth, adminOnly, async (req, res) => {
    let content;
    try {
        content = normalizeClanBookContent(req.body);
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }

    try {
        const savedContent = await ClanBookContent.findOneAndUpdate(
            {},
            {
                $set: {
                    ...content,
                    updated_at: new Date(),
                    updated_by: req.user.id
                }
            },
            { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
        ).lean();
        await logToDB(req, 'update', 'cập nhật nội dung sổ gia phả');
        res.json({
            success: true,
            message: 'Đã lưu nội dung sổ gia phả.',
            content: {
                ...content,
                updated_at: savedContent.updated_at,
                updated_by: req.user.username
            }
        });
    } catch (error) {
        console.error('Lỗi lưu nội dung sổ gia phả:', error);
        res.status(500).json({ success: false, message: 'Không thể lưu nội dung sổ gia phả.' });
    }
});

const authorizeMemberEdit = async (req, res, next) => {
    try {
        const member = await Member.findOne({ id: req.params.id })
            .select('id branch image full_name')
            .lean();
        if (!member) {
            return res.status(404).json({ message: 'Không tìm thấy thành viên' });
        }
        if (!canEditMember(req.user, member)) {
            return res.status(403).json({ message: 'Bạn không có quyền sửa thành viên thuộc phái này.' });
        }
        req.memberToEdit = member;
        next();
    } catch (error) {
        console.error('Lỗi kiểm tra quyền sửa thành viên:', error);
        res.status(500).json({ message: 'Không thể xác minh quyền sửa thành viên.' });
    }
};

const authorizeMemberCreate = (req, res, next) => {
    // Chấp nhận branch từ query hoặc body. Luồng tạo phối ngẫu nhanh gửi
    // branch trong JSON body; chỉ kiểm tra query sẽ từ chối trước khi tới
    // validateCreatedMemberBranch dù người dùng có quyền với đúng phái đó.
    const requestedBranch = req.query.branch ?? req.body?.branch;
    if (!canCreateMember(req.user, requestedBranch)) {
        return res.status(403).json({ message: 'Bạn không có quyền thêm thành viên vào phái này.' });
    }
    next();
};

const cleanupUnauthorizedMemberUpload = async req => {
    if (!req.file) return true;

    const publicId = extractMemberImagePublicId(req.file.path, cloudinary.config().cloud_name);
    if (!publicId) {
        console.error('Không thể xác minh ảnh tải lên để dọn sau khi từ chối quyền.');
        return false;
    }

    try {
        const result = await cloudinary.uploader.destroy(publicId);
        if (result.result === 'ok' || result.result === 'not found') return true;
        console.error(`Không thể dọn ảnh tải lên không được phép (${publicId}):`, result);
    } catch (error) {
        console.error(`Lỗi dọn ảnh tải lên không được phép (${publicId}):`, error);
    }
    return false;
};

const validateCreatedMemberBranch = async (req, res, next) => {
    if (canCreateMember(req.user, req.body.branch)) return next();

    const cleanedUp = await cleanupUnauthorizedMemberUpload(req);
    return res.status(403).json({
        message: 'Phái của thành viên mới không khớp với quyền được cấp.',
        ...(cleanedUp ? {} : { imageCleanupWarning: 'Không thể xác minh hoặc dọn ảnh vừa tải lên.' })
    });
};

const validateEditedMemberBranch = async (req, res, next) => {
    if (req.body.branch === undefined || canCreateMember(req.user, req.body.branch)) return next();

    const cleanedUp = await cleanupUnauthorizedMemberUpload(req);
    return res.status(403).json({
        message: 'Bạn không có quyền chuyển thành viên sang phái khác.',
        ...(cleanedUp ? {} : { imageCleanupWarning: 'Không thể xác minh hoặc dọn ảnh vừa tải lên.' })
    });
};

router.get('/activities', tenantAuth, async (req, res) => {
    try {
        const pageSize = 100;
        const { before, beforeId } = req.query;
        const filter = {};

        if (before !== undefined || beforeId !== undefined) {
            const beforeDate = new Date(before);
            if (
                typeof before !== 'string'
                || !Number.isFinite(beforeDate.getTime())
                || typeof beforeId !== 'string'
                || !mongoose.isValidObjectId(beforeId)
            ) {
                return res.status(400).json({ success: false, message: 'Mốc lịch sử hoạt động không hợp lệ.' });
            }

            filter.$or = [
                { created_at: { $lt: beforeDate } },
                { created_at: beforeDate, _id: { $lt: new mongoose.Types.ObjectId(beforeId) } }
            ];
        }

        const logs = await Activity.find(filter)
            .sort({ created_at: -1, _id: -1 })
            .limit(pageSize + 1)
            .lean();
        const hasMore = logs.length > pageSize;
        if (hasMore) logs.pop();

        const lastLog = logs[logs.length - 1];
        const nextCursor = hasMore && lastLog
            ? { before: lastLog.created_at, beforeId: lastLog._id }
            : null;

        const displayLogs = logs.map(log => ({
            ...log,
            description: redactPostImageData(shortenMemberImageUrlsInDescription(log.description))
        }));
        res.json({ success: true, logs: displayLogs, hasMore, nextCursor });
    } catch (error) {
        console.error('Lỗi tải hoạt động:', error);
        res.status(500).json({ success: false, message: 'Không thể tải lịch sử hoạt động.' });
    }
});

router.delete('/activities', tenantAuth, adminOnly, async (req, res) => {
    try {
        await Activity.deleteMany({});
        res.json({ success: true });
    } catch (error) {
        console.error('Lỗi xóa hoạt động:', error);
        res.status(500).json({ success: false, message: 'Không thể xóa lịch sử hoạt động.' });
    }
});

router.get('/version', tenantAuth, async (req, res) => {
    const isNonProductionDeployment = process.env.VERCEL_ENV
        && process.env.VERCEL_ENV !== 'production';
    const isLocalDevelopment = process.env.NODE_ENV !== 'production'
        && !process.env.VERCEL_ACCESS_TOKEN;
    if (isNonProductionDeployment || isLocalDevelopment) {
        return res.json({ success: true, version: formatDeploymentVersion(0) });
    }

    const deploymentId = process.env.VERCEL_DEPLOYMENT_ID
        || process.env.VERCEL_URL
        || process.env.VERCEL_GIT_COMMIT_SHA;
    const getObservedVersion = async warning => {
        const patch = await countObservedDeployments({ DeploymentVersion, deploymentId });
        return {
            success: true,
            version: formatDeploymentVersion(patch),
            source: 'observed',
            warning
        };
    };
    const accessToken = process.env.VERCEL_ACCESS_TOKEN;
    const projectId = process.env.VERCEL_PROJECT_ID;
    if (!accessToken || !projectId) {
        try {
            return res.json(await getObservedVersion(
                'Số phiên bản dựa trên các bản production đã được truy cập; bản chưa có lượt truy cập có thể chưa được tính.'
            ));
        } catch (error) {
            console.error('Lỗi ghi nhận phiên bản production đã truy cập:', error);
            return res.status(503).json({
                success: false,
                message: 'Không thể xác định phiên bản deploy. Vui lòng kiểm tra mã triển khai production.'
            });
        }
    }

    try {
        const teamId = process.env.VERCEL_TEAM_ID;
        let baseline = await DeploymentVersion.findById('site').lean();

        if (!baseline) {
            const deployments = await getVercelDeployments({
                accessToken,
                projectId,
                teamId,
                maxPages: 1
            });
            const productionDeployment = getLatestProductionDeployment(deployments);

            try {
                baseline = await DeploymentVersion.findOneAndUpdate(
                    { _id: 'site' },
                    {
                        $setOnInsert: {
                            baselineDeployId: productionDeployment.uid,
                            baselineCreatedAt: new Date(productionDeployment.created)
                        }
                    },
                    { upsert: true, new: true, setDefaultsOnInsert: true }
                ).lean();
            } catch (error) {
                if (error.code !== 11000) throw error;
                baseline = await DeploymentVersion.findById('site').lean();
                if (!baseline) throw error;
            }
        }

        const deployments = await getVercelDeployments({
            accessToken,
            projectId,
            teamId,
            since: baseline.baselineCreatedAt.getTime()
        });
        const patch = countSuccessfulDeploymentsSince(deployments, {
            id: baseline.baselineDeployId,
            createdAt: baseline.baselineCreatedAt
        });

        res.json({ success: true, version: formatDeploymentVersion(patch), source: 'vercel' });
    } catch (error) {
        console.error('Lỗi xác định phiên bản từ lịch sử deploy Vercel:', error);
        try {
            return res.json(await getObservedVersion(
                'Bộ đếm Vercel API không khả dụng; số phiên bản dựa trên các bản production đã được truy cập và có thể chưa gồm bản chưa được mở.'
            ));
        } catch (fallbackError) {
            console.error('Lỗi ghi nhận phiên bản production dự phòng:', fallbackError);
            return res.status(503).json({
                success: false,
                message: 'Không thể xác định phiên bản deploy. Vui lòng kiểm tra cấu hình Vercel API và mã triển khai production.'
            });
        }
    }
});

router.get('/stats/visit', tenantAuth, async (req, res) => {
    try {
        const counter = req.query.increment === 'true'
            ? await VisitCounter.findOneAndUpdate(
                { _id: 'site' },
                { $inc: { count: 1 } },
                { new: true, upsert: true, setDefaultsOnInsert: true }
            )
            : await VisitCounter.findById('site').lean();

        res.json({ success: true, count: counter ? counter.count : 0 });
    } catch (error) {
        console.error('Lỗi cập nhật lượt truy cập:', error);
        res.status(500).json({ success: false, message: 'Không thể tải lượt truy cập.' });
    }
});

router.get('/contributions', tenantAuth, async (req, res) => {
    try {
        const isAdminUser = req.user && (req.user.role === 'admin' || req.user.role === 'owner');
        const filter = isAdminUser ? {} : { created_by: req.user.id };
        const contributions = await ContributionRequest.find(filter)
            .sort({ created_at: -1 })
            .lean();

        res.json({ success: true, data: contributions });
    } catch (error) {
        console.error('Lỗi tải đề nghị cập nhật gia phả:', error);
        res.status(500).json({ success: false, message: 'Không thể tải danh sách đề nghị.' });
    }
});

router.post('/contributions', tenantAuth, async (req, res) => {
    try {
        const title = String(req.body.title || '').trim();
        const summary = String(req.body.summary || '').trim();
        const requestType = String(req.body.request_type || 'edit').trim();
        if (!title) {
            return res.status(400).json({ success: false, message: 'Vui lòng nhập tiêu đề đề nghị.' });
        }
        if (!summary) {
            return res.status(400).json({ success: false, message: 'Vui lòng mô tả nội dung cần đề nghị cập nhật.' });
        }

        const validTypes = ['edit', 'add', 'document', 'relationship'];
        if (!validTypes.includes(requestType)) {
            return res.status(400).json({ success: false, message: 'Loại đề nghị không hợp lệ.' });
        }

        const contributorRole = String(req.user.role || 'viewer');
        const contributorBranch = req.user.inputBranch ? String(req.user.inputBranch) : (
            contributorRole.startsWith('branch_') ? contributorRole.replace('branch_', '') : ''
        );
        const memberId = String(req.body.member_id || '').trim();
        let memberName = String(req.body.member_name || '').trim();
        if (memberId) {
            const linkedMember = await Member.findOne({ id: memberId }).select('id full_name').lean();
            if (!linkedMember) return res.status(400).json({ success: false, message: 'Thành viên được đề cập không thuộc dòng họ đang chọn hoặc không tồn tại.' });
            if (!memberName) memberName = linkedMember.full_name || '';
        }

        const contribution = await ContributionRequest.create({
            request_type: requestType,
            title,
            member_id: memberId,
            member_name: memberName,
            summary,
            reason: String(req.body.reason || '').trim(),
            evidence: String(req.body.evidence || '').trim(),
            created_by: String(req.user.id || ''),
            created_by_name: String(req.user.username || 'Người dùng'),
            contributor_name: String(req.user.username || 'Người dùng'),
            contributor_role: contributorRole,
            contributor_branch: contributorBranch,
            status: 'pending'
        });

        res.status(201).json({ success: true, data: contribution });
    } catch (error) {
        console.error('Lỗi tạo đề nghị cập nhật gia phả:', error);
        res.status(500).json({ success: false, message: 'Không thể gửi đề nghị cập nhật gia phả.' });
    }
});

router.put('/contributions/:id', tenantAuth, adminOnly, async (req, res) => {
    try {
        const { status, review_note } = req.body;
        const validStatus = ['pending', 'under_review', 'approved', 'rejected', 'needs_info'];
        if (!validStatus.includes(status)) {
            return res.status(400).json({ success: false, message: 'Trạng thái duyệt không hợp lệ.' });
        }

        const contribution = await ContributionRequest.findById(req.params.id);
        if (!contribution) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy đề nghị cần xử lý.' });
        }

        contribution.status = status;
        contribution.review_note = String(review_note || '').trim();
        contribution.reviewed_by = String(req.user.username || 'Admin');
        await contribution.save();

        res.json({ success: true, data: contribution });
    } catch (error) {
        console.error('Lỗi cập nhật trạng thái đề nghị gia phả:', error);
        res.status(500).json({ success: false, message: 'Không thể cập nhật trạng thái đề nghị.' });
    }
});

router.delete('/contributions/:id', tenantAuth, adminOnly, async (req, res) => {
    try {
        const contribution = await ContributionRequest.findById(req.params.id);
        if (!contribution) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy đề nghị cần xóa.' });
        }
        if (!['approved', 'rejected'].includes(contribution.status)) {
            return res.status(409).json({ success: false, message: 'Chỉ có thể xóa đề nghị đã duyệt hoặc từ chối.' });
        }

        await contribution.deleteOne();
        res.json({ success: true });
    } catch (error) {
        console.error('Lỗi xóa đề nghị gia phả:', error);
        res.status(500).json({ success: false, message: 'Không thể xóa đề nghị.' });
    }
});

// --- Logic Xử lý Trực tiếp (Thay thế memberController) ---

const getMembers = async (req, res) => {
    try {
        const members = await Member.find().sort({ generation: 1, order: 1 });
        res.json(members.map(member => {
            const memberData = member.toObject();
            memberData.image = normalizeImagePath(memberData.image);
            return memberData;
        }));
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

router.post('/assistant/query', tenantAuth, async (req, res) => {
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question || question.length > 500) {
        return res.status(400).json({
            success: false,
            message: 'Câu hỏi phải có từ 1 đến 500 ký tự.'
        });
    }

    let members;
    let localAnswer;
    try {
        members = await Member.find()
            .select('id full_name gender fid mid pid generation branch birth_date death_date is_live image job order')
            .lean();
        localAnswer = answerGenealogyQuestion(question, members);
    } catch (error) {
        console.error('Lỗi tra cứu dữ liệu trợ lý gia phả:', error.message);
        return res.status(500).json({
            success: false,
            message: 'Không thể tra cứu gia phả lúc này. Vui lòng thử lại sau.'
        });
    }

    if (!isUnsupportedGenealogyAnswer(localAnswer)) {
        return res.json({ success: true, answer: localAnswer, mode: 'genealogy-data' });
    }

    if (!process.env.OPENAI_API_KEY) {
        return res.status(503).json({
            success: false,
            message: 'Câu hỏi này cần ChatGPT nhưng máy chủ chưa được cấu hình OPENAI_API_KEY.'
        });
    }

    try {
        const relevantMembers = getRelevantGenealogyMembers(question, members);
        const answer = await answerWithOpenAI(question, relevantMembers);
        return res.json({ success: true, answer, mode: 'openai' });
    } catch (error) {
        console.error('Lỗi tra cứu bằng ChatGPT:', error.message);
        const status = error.status;
        const message = status === 401 || status === 403
            ? 'OpenAI từ chối API key hoặc quyền truy cập. Hãy kiểm tra OPENAI_API_KEY trên máy chủ.'
            : status === 429
                ? 'OpenAI API đang hết hạn mức hoặc vượt giới hạn yêu cầu. Hãy kiểm tra billing và usage của OpenAI API.'
                : status === 404
                    ? 'Model OpenAI không khả dụng. Hãy kiểm tra biến OPENAI_MODEL hoặc dùng model mặc định.'
                    : status >= 500
                        ? 'Dịch vụ OpenAI đang gặp sự cố. Vui lòng thử lại sau.'
                        : 'Không thể nhận câu trả lời từ ChatGPT lúc này. Hãy kiểm tra log máy chủ để biết chi tiết.';
        res.status(502).json({
            success: false,
            message
        });
    }
});

const getGenealogyDiagnostics = async (req, res) => {
    try {
        const members = await Member.find()
            .select('id full_name fid mid pid generation order gender birth_date birth_calendar birth_lunar_year birth_lunar_month birth_lunar_day birth_lunar_is_leap death_date death_calendar death_lunar_year death_lunar_month death_lunar_day death_lunar_is_leap is_live')
            .lean();
        const diagnostics = validateGenealogy(members, { extended: true });
        const issueLimit = 200;
        res.json({
            ...diagnostics,
            issues: diagnostics.issues.slice(0, issueLimit),
            truncatedIssueCount: Math.max(0, diagnostics.issues.length - issueLimit)
        });
    } catch (err) {
        console.error('Lỗi kiểm tra tính nhất quán gia phả:', err);
        res.status(500).json({ success: false, message: 'Không thể kiểm tra dữ liệu gia phả.' });
    }
};

const exportGenealogyDiagnostics = async (req, res) => {
    try {
        const members = await Member.find()
            .select('id full_name fid mid pid generation order gender birth_date birth_calendar birth_lunar_year birth_lunar_month birth_lunar_day birth_lunar_is_leap death_date death_calendar death_lunar_year death_lunar_month death_lunar_day death_lunar_is_leap is_live')
            .lean();
        const { issues } = validateGenealogy(members, { extended: true });
        const date = new Date().toISOString().slice(0, 10);
        res.set('Content-Type', 'text/csv; charset=utf-8');
        res.set('Content-Disposition', `attachment; filename="genealogy-diagnostics-${date}.csv"`);
        res.send(toGenealogyDiagnosticsCsv(issues));
    } catch (err) {
        console.error('Lỗi xuất báo cáo tính nhất quán gia phả:', err);
        res.status(500).json({ success: false, message: 'Không thể xuất báo cáo dữ liệu gia phả.' });
    }
};


const normalizeMemberGpsFields = data => {
    const result = { ...data };
    for (const field of ['latitude', 'longitude']) {
        if (result[field] === '' || result[field] === null || result[field] === undefined) {
            result[field] = null;
            continue;
        }
        const number = Number(result[field]);
        const min = field === 'latitude' ? -90 : -180;
        const max = field === 'latitude' ? 90 : 180;
        if (!Number.isFinite(number) || number < min || number > max) {
            throw new Error(field === 'latitude' ? 'Vĩ độ phải nằm trong khoảng -90 đến 90.' : 'Kinh độ phải nằm trong khoảng -180 đến 180.');
        }
        result[field] = number;
    }
    if ((result.latitude === null) !== (result.longitude === null)) {
        throw new Error('Vui lòng nhập đủ cả vĩ độ và kinh độ, hoặc xóa cả hai tọa độ.');
    }
    for (const [field, max] of [['gps_province',120],['gps_province_code',12],['gps_ward',120],['gps_ward_code',12],['gps_hamlet',180]]) {
        if (result[field] !== undefined) result[field] = String(result[field] || '').trim().slice(0, max);
    }
    if (result.gps_precision !== undefined && !['exact','ward',''].includes(String(result.gps_precision))) {
        throw new Error('Mức chính xác vị trí không hợp lệ.');
    }
    return result;
};

const createMember = async (req, res) => {
    try {
        // Chuẩn hóa PID ngay tại máy chủ để bản ghi phối ngẫu luôn lưu ID
        // của người được ghép, không phụ thuộc kiểu dữ liệu từ client.
        const newPidValue = req.body.pid;
        const newPid = newPidValue == null || String(newPidValue).trim() === ''
            ? null
            : String(newPidValue).trim();
        const newMemberData = { ...req.body, pid: newPid };
        const isSpouse = isSpouseMember(newMemberData);
        const newSheetName = isSpouse ? 'dData' : 'Data';
        const existingIds = await Member.find().select('id').lean();
        // Phối ngẫu luôn dùng dData và dãy ID riêng bắt đầu sau 5000.
        // Lấy mốc lớn nhất từ toàn bộ ID phối ngẫu đã tồn tại để tránh trùng
        // kể cả khi bộ đếm sequence bị cũ hoặc bị lệch.
        const sequenceFloor = isSpouse
            ? getSpouseSequenceFloor(existingIds)
            : getMemberSequenceFloor(existingIds, newSheetName);
        if (newSheetName === 'Data' && sequenceFloor >= MEMBER_SHEET_ID_BOUNDARY) {
            return res.status(409).json({
                message: 'Đã hết mã thành viên dành cho sheet Data (ID phải nhỏ hơn 5001).'
            });
        }
        // Cấp ID từ ID lớn nhất đang thực sự tồn tại trong MongoDB.
        // Không tăng bộ đếm riêng trước các bước kiểm tra: request bị từ chối
        // sẽ không làm mất một số ID và tạo khoảng nhảy +2.
        let newId = getNextAvailableMemberId(existingIds, sequenceFloor);
        if (newSheetName === 'Data' && Number(newId) > MEMBER_SHEET_ID_BOUNDARY) {
            return res.status(409).json({
                message: 'Đã hết mã thành viên dành cho sheet Data (ID phải nhỏ hơn 5001).'
            });
        }
        if (isSpouse && !isValidSpouseMemberId(newId, newPid, existingIds)) {
            return res.status(409).json({
                message: 'Không thể cấp mã phối ngẫu hợp lệ. Mã phải lớn hơn 5000 và không được trùng với bất kỳ thành viên nào. Vui lòng thử lại.'
            });
        }
        const allowMultipleWives = (req.body.allow_multiple_wives === true
            || req.body.allow_multiple_wives === 'true')
            && req.body.gender === 'Nữ';
        if (newPid) {
            const selectedSpouse = await Member.findOne({ id: newPid }).select('id pid gender').lean();
            if (!selectedSpouse) {
                return res.status(400).json({ message: 'Không tìm thấy người được chọn để liên kết vợ/chồng.' });
            }

            // Kiểm tra huyết thống ở máy chủ; cờ đa thê không được phép bỏ qua bước này.
            const existingGenealogy = await Member.find().select('id fid mid').lean();
            const proposedMember = { ...req.body, id: newId };
            if (areBloodRelated(newId, newPid, [...existingGenealogy, proposedMember])) {
                return res.status(409).json({
                    message: 'Không thể liên kết vợ/chồng: hai người có quan hệ huyết thống theo dữ liệu cha/mẹ đã ghi nhận.'
                });
            }

            const isAllowedPolygamy = allowMultipleWives && selectedSpouse.gender === 'Nam';
            if (selectedSpouse.pid && !isAllowedPolygamy) {
                return res.status(409).json({ message: 'Người được chọn đã có liên kết PID. Vui lòng chọn người chưa có PID.' });
            }
        }
        // Ghi PID trực tiếp vào payload lưu MongoDB; không chỉ dùng PID
        // tạm để xác định sheet hoặc cập nhật chiều liên kết của người còn lại.
        const memberData = { ...normalizeMemberGpsFields(req.body), pid: newPid };
        // Lưu riêng ngày âm lịch; không thay đổi chuỗi ngày lịch sử đang dùng ở các màn hình cũ.
        for (const field of ['birth_calendar','death_calendar']) {
            if (!['solar','lunar',''].includes(String(memberData[field] || ''))) delete memberData[field];
        }
        for (const field of ['birth_lunar_year','birth_lunar_month','birth_lunar_day','death_lunar_year','death_lunar_month','death_lunar_day','death_anniv_lunar_month','death_anniv_lunar_day']) {
            if (memberData[field] === '' || memberData[field] === null || memberData[field] === undefined) delete memberData[field];
            else memberData[field] = Number(memberData[field]);
        }
        for (const field of ['birth_lunar_is_leap','death_lunar_is_leap','death_anniv_lunar_is_leap']) {
            if (memberData[field] !== undefined) memberData[field] = memberData[field] === true || memberData[field] === 'true' || memberData[field] === '1';
        }
        delete memberData.allow_multiple_wives;
        
        // Xử lý ảnh upload
        let imagePath = '';
        if (req.file) {
            imagePath = normalizeImagePath(req.file.path);
        }
        console.log('📸 Dữ liệu tạo thành viên:', { ...req.body, image: imagePath });

        const newMember = new Member({
            ...memberData,
            // Đặt sau spread để bảo đảm PID không bị giá trị từ req.body ghi đè.
            pid: newPid,
            sheet_source: newSheetName,
            image: imagePath, // Lưu đường dẫn ảnh
            id: newId
        });
        // Nếu hai request đồng thời chọn cùng một ID, unique index của MongoDB
        // chỉ cho một request lưu. Request còn lại lấy lại ID lớn nhất mới và thử lại.
        let saveAttempts = 0;
        while (true) {
            try {
                newMember.id = newId;
                await newMember.save();
                break;
            } catch (saveError) {
                if (saveError.code !== 11000 || saveAttempts >= 4) throw saveError;

                const latestIds = await Member.find().select('id').lean();
                const latestFloor = isSpouse
                    ? getSpouseSequenceFloor(latestIds)
                    : getMemberSequenceFloor(latestIds, newSheetName);
                newId = getNextAvailableMemberId(latestIds, latestFloor);

                if (newSheetName === 'Data' && Number(newId) > MEMBER_SHEET_ID_BOUNDARY) {
                    throw new Error('Đã hết mã thành viên dành cho sheet Data (ID phải nhỏ hơn 5001).');
                }
                if (isSpouse && !isValidSpouseMemberId(newId, newPid, latestIds)) {
                    throw new Error('Không thể cấp mã phối ngẫu hợp lệ sau khi có request đồng thời.');
                }
                saveAttempts += 1;
            }
        }

        // Nếu có gán vợ/chồng, xử lý quan hệ 2 chiều và ngắt các liên kết cũ
        const relatedMembersBefore = [];
        if (newPid) {
            // Tìm người vợ/chồng mới được gán
            const spouse = await Member.findOne({ id: newPid });
            if (spouse) relatedMembersBefore.push(spouse.toObject());
            // Nếu người đó đang có vợ/chồng khác, ngắt liên kết đó trước
            const preserveExistingWife = allowMultipleWives && spouse?.gender === 'Nam';
            if (spouse && spouse.pid && !preserveExistingWife) {
                const previousSpouse = await Member.findOne({ id: spouse.pid });
                if (previousSpouse) relatedMembersBefore.push(previousSpouse.toObject());
                await Member.updateOne({ id: spouse.pid }, { $set: { pid: null } });
            }
            // Tạo liên kết 2 chiều mới
            await Member.updateOne({ id: newPid }, { $set: { pid: newId } });
        }

        const details = await formatMemberDetails(newMember);
        await logToDB(req, 'create', `thêm thành viên: ${newMember.full_name}${details}`);
        const relatedMembersAfter = await Member.find({
            id: { $in: relatedMembersBefore.map(member => member.id) }
        }).lean();
        const relatedMembersAfterById = new Map(relatedMembersAfter.map(member => [String(member.id), member]));
        const createAuditSnapshots = [{ member_id: String(newMember.id), before: null, after: newMember }];
        const createAuditIds = new Set([String(newMember.id)]);
        for (const previousMember of relatedMembersBefore) {
            const relatedId = String(previousMember.id);
            if (createAuditIds.has(relatedId)) continue;
            createAuditIds.add(relatedId);
            createAuditSnapshots.push({
                member_id: relatedId,
                before: previousMember,
                after: relatedMembersAfterById.get(relatedId) || null
            });
        }
        await recordMemberAudit(req, {
            action_type: 'create',
            target_member_id: newMember.id,
            target_member_name: newMember.full_name,
            summary: 'Thêm thành viên và cập nhật các liên kết phối ngẫu liên quan',
            snapshots: createAuditSnapshots
        });
        for (const previousMember of relatedMembersBefore) {
            const updatedMember = relatedMembersAfterById.get(String(previousMember.id));
            if (updatedMember) await logMemberChanges(req, previousMember, updatedMember);
        }

        res.status(201).json(newMember);
    } catch (err) {
        res.status(400).json({ message: "Lỗi tạo thành viên: " + err.message });
    }
};

const updateMember = async (req, res) => {
    try {
        const { id } = req.params; // ID của member đang sửa (M)
        const newPid = req.body.pid || null; // ID của vợ/chồng mới (S_new)
        
        // Xử lý ảnh upload (nếu có)
        let updateData = normalizeMemberGpsFields(req.body);
        for (const field of ['birth_calendar','death_calendar']) {
            if (updateData[field] !== undefined && !['solar','lunar',''].includes(String(updateData[field]))) {
                return res.status(400).json({ message: 'Kiểu lịch ngày sinh/ngày mất không hợp lệ.' });
            }
        }
        for (const field of ['birth_lunar_year','birth_lunar_month','birth_lunar_day','death_lunar_year','death_lunar_month','death_lunar_day','death_anniv_lunar_month','death_anniv_lunar_day']) {
            if (updateData[field] === '') updateData[field] = null;
            else if (updateData[field] !== undefined && updateData[field] !== null) updateData[field] = Number(updateData[field]);
            if (updateData[field] !== undefined && updateData[field] !== null) {
                if (!Number.isInteger(updateData[field])) return res.status(400).json({ message: 'Thành phần ngày âm lịch phải là số nguyên hợp lệ.' });
                const isYear = field.endsWith('_year');
                const isMonth = field.endsWith('_month');
                const min = isYear ? 1200 : 1;
                const max = isYear ? 2200 : (isMonth ? 12 : 30);
                if (updateData[field] < min || updateData[field] > max) return res.status(400).json({ message: 'Ngày âm lịch nằm ngoài giới hạn hợp lệ.' });
            }
        }
        for (const field of ['birth_lunar_is_leap','death_lunar_is_leap','death_anniv_lunar_is_leap']) {
            if (updateData[field] !== undefined) updateData[field] = updateData[field] === true || updateData[field] === 'true' || updateData[field] === '1';
        }
        // Lấy trạng thái cũ của M để biết vợ/chồng cũ (S_old)
        const memberM_before = await Member.findOne({ id: id });
        if (!memberM_before) return res.status(404).json({ message: "Không tìm thấy thành viên" });
        const removeImage = req.body.remove_image === true || req.body.remove_image === 'true';
        delete updateData.remove_image;
        if (req.file) {
            updateData.image = normalizeImagePath(req.file.path);
        } else if (removeImage) {
            updateData.image = '';
        } else if (memberM_before.image) {
            updateData.image = normalizeImagePath(memberM_before.image);
        }
        const oldPid = memberM_before.pid || null;
        const allowMultipleWives = (req.body.allow_multiple_wives === true
            || req.body.allow_multiple_wives === 'true')
            && req.body.gender === 'Nữ';
        delete updateData.allow_multiple_wives;
        const selectedSpouseForValidation = newPid
            ? await Member.findOne({ id: newPid }).select('id pid gender').lean()
            : null;
        if (newPid && !selectedSpouseForValidation) {
            return res.status(400).json({ message: 'Không tìm thấy người được chọn để liên kết vợ/chồng.' });
        }
        if (newPid && String(newPid) !== String(oldPid || '')) {
            // Dùng dữ liệu cha/mẹ sau chỉnh sửa để không thể lách kiểm tra huyết thống.
            const existingGenealogy = await Member.find().select('id fid mid').lean();
            const proposedMember = {
                ...memberM_before.toObject(),
                ...req.body,
                id: String(id)
            };
            if (areBloodRelated(id, newPid, [
                ...existingGenealogy.filter(member => String(member.id) !== String(id)),
                proposedMember
            ])) {
                return res.status(409).json({
                    message: 'Không thể liên kết vợ/chồng: hai người có quan hệ huyết thống theo dữ liệu cha/mẹ đã ghi nhận.'
                });
            }
        }
        const isAllowedPolygamy = allowMultipleWives && selectedSpouseForValidation?.gender === 'Nam';
        if (selectedSpouseForValidation?.pid &&
            String(selectedSpouseForValidation.pid) !== String(id) &&
            !isAllowedPolygamy) {
            return res.status(409).json({ message: 'Người được chọn đã có liên kết PID. Vui lòng chọn người chưa có PID.' });
        }
        const spouseAlreadyLinked = Boolean(
            newPid
            && String(newPid) !== String(oldPid || '')
            && await Member.exists({ id: newPid, pid: id })
        );

        // Nếu quan hệ vợ/chồng không đổi, chỉ cần cập nhật và thoát
        if (oldPid === newPid || spouseAlreadyLinked) {
            if (spouseAlreadyLinked) delete updateData.pid;
            const updatedMember = await Member.findOneAndUpdate({ id: id }, updateData, { new: true });
            await recordMemberAudit(req, {
                action_type: 'update',
                target_member_id: id,
                target_member_name: updatedMember.full_name,
                summary: 'Chỉnh sửa hồ sơ thành viên',
                snapshots: [{ member_id: id, before: memberM_before, after: updatedMember }]
            });
            await scheduleMemberChangeLog(req, memberM_before, updatedMember);
            await cleanupPreviousMemberImage(memberM_before, updatedMember, res);

            return res.json(updatedMember);
        }

        // Ngắt liên kết của vợ/chồng cũ (S_old)
        const relatedMembersBefore = [];
        if (oldPid) {
            const oldSpouse = await Member.findOne({ id: oldPid });
            if (oldSpouse) relatedMembersBefore.push(oldSpouse.toObject());
            await Member.updateOne({ id: oldPid }, { $set: { pid: null } });
        }

        // Ngắt liên kết của vợ/chồng hiện tại của S_new (nếu có) và gán liên kết mới
        if (newPid) {
            const memberS_new = await Member.findOne({ id: newPid });
            if (memberS_new) relatedMembersBefore.push(memberS_new.toObject());
            const preserveExistingWife = allowMultipleWives && memberS_new?.gender === 'Nam';
            if (memberS_new && memberS_new.pid && !preserveExistingWife) {
                const previousSpouse = await Member.findOne({ id: memberS_new.pid });
                if (previousSpouse) relatedMembersBefore.push(previousSpouse.toObject());
                await Member.updateOne({ id: memberS_new.pid }, { $set: { pid: null } });
            }
            await Member.updateOne({ id: newPid }, { $set: { pid: id } }); // Gán S_new trỏ về M
        }

        // Cập nhật M với pid mới và các thông tin khác
        const updatedMember = await Member.findOneAndUpdate(
            { id: id }, 
            updateData, 
            { new: true } // Trả về dữ liệu mới sau khi update
        );
        await logMemberChanges(req, memberM_before, updatedMember);
        const relatedMembersAfter = await Member.find({
            id: { $in: [...new Set(relatedMembersBefore.map(member => String(member.id)))].filter(memberId => memberId !== String(id)) }
        }).lean();
        const relatedMembersAfterById = new Map(relatedMembersAfter.map(member => [String(member.id), member]));
        const updateAuditSnapshots = [{ member_id: String(id), before: memberM_before, after: updatedMember }];
        const updateAuditIds = new Set([String(id)]);
        for (const previousMember of relatedMembersBefore) {
            const relatedId = String(previousMember.id);
            if (updateAuditIds.has(relatedId)) continue;
            updateAuditIds.add(relatedId);
            updateAuditSnapshots.push({
                member_id: relatedId,
                before: previousMember,
                after: relatedMembersAfterById.get(relatedId) || null
            });
        }
        await recordMemberAudit(req, {
            action_type: 'update',
            target_member_id: id,
            target_member_name: updatedMember.full_name,
            summary: 'Chỉnh sửa hồ sơ và quan hệ vợ/chồng liên quan',
            snapshots: updateAuditSnapshots
        });
        await cleanupPreviousMemberImage(memberM_before, updatedMember, res);
        const relatedMembersLogged = new Set();
        for (const previousMember of relatedMembersBefore) {
            const memberId = String(previousMember.id);
            if (relatedMembersLogged.has(memberId) || memberId === String(id)) continue;
            relatedMembersLogged.add(memberId);
            const relatedMember = relatedMembersAfterById.get(memberId);
            if (relatedMember) await scheduleMemberChangeLog(req, previousMember, relatedMember);
        }

        res.json(updatedMember);
    } catch (err) {
        res.status(400).json({ message: "Lỗi cập nhật: " + err.message });
    }
};

const updateMemberImage = async (req, res) => {
    if (!req.file) {
        return res.status(400).json({ message: 'Vui lòng chọn ảnh thành viên.' });
    }

    const newImage = normalizeImagePath(req.file.path);
    try {
        const memberBefore = await Member.findOne({ id: req.params.id });
        if (!memberBefore) {
            await cleanupMemberImageIfUnused(newImage, req.params.id, res);
            return res.status(404).json({ message: 'Không tìm thấy thành viên' });
        }
        const updatedMember = await Member.findOneAndUpdate(
            { id: req.params.id },
            { $set: { image: newImage } },
            { new: true, runValidators: true }
        );
        if (!updatedMember) {
            await cleanupMemberImageIfUnused(newImage, req.params.id, res);
            return res.status(404).json({ message: 'Không tìm thấy thành viên' });
        }

        await recordMemberAudit(req, {
            action_type: 'update',
            target_member_id: updatedMember.id,
            target_member_name: updatedMember.full_name,
            summary: 'Cập nhật ảnh đại diện thành viên',
            snapshots: [{ member_id: updatedMember.id, before: memberBefore, after: updatedMember }]
        });
        await cleanupPreviousMemberImage(memberBefore, updatedMember, res);

        await logToDB(req, 'update', `cập nhật ảnh thành viên ${updatedMember.full_name}`);
        return res.json(updatedMember);
    } catch (error) {
        await cleanupMemberImageIfUnused(newImage, req.params.id, res);
        console.error('Lỗi cập nhật ảnh thành viên:', error);
        return res.status(500).json({ message: 'Không thể lưu ảnh thành viên.' });
    }
};

const deleteMember = async (req, res) => {
    try {
        const { id } = req.params;
        const memberToDelete = await Member.findOne({ id: id });
        if (!memberToDelete) {
            return res.status(404).json({ message: "Không tìm thấy thành viên để xóa" });
        }

        const affectedMembers = await Member.find({
            $or: [{ fid: id }, { mid: id }, { pid: id }]
        }).lean();

        // Xóa thành viên khỏi database
        await Member.deleteOne({ id: id });

        // Cập nhật lại các thành viên khác có liên quan (gỡ bỏ liên kết)
        await Member.updateMany({ fid: id }, { $set: { fid: null } }); // Gỡ liên kết cha
        await Member.updateMany({ mid: id }, { $set: { mid: null } }); // Gỡ liên kết mẹ
        await Member.updateMany({ pid: id }, { $set: { pid: null } }); // Gỡ liên kết vợ/chồng

        const updatedRelatedMembers = await Member.find({
            id: { $in: affectedMembers.map(member => member.id) }
        }).lean();
        const updatedRelatedById = new Map(updatedRelatedMembers.map(member => [String(member.id), member]));
        const deleteAuditSnapshots = [{ member_id: String(id), before: memberToDelete, after: null }];
        for (const previousMember of affectedMembers) {
            deleteAuditSnapshots.push({
                member_id: String(previousMember.id),
                before: previousMember,
                after: updatedRelatedById.get(String(previousMember.id)) || null
            });
        }
        await recordMemberAudit(req, {
            action_type: 'delete',
            target_member_id: id,
            target_member_name: memberToDelete.full_name,
            summary: 'Xóa thành viên và gỡ các liên kết cha, mẹ, vợ/chồng liên quan',
            snapshots: deleteAuditSnapshots
        });
        await cleanupMemberImageIfUnused(memberToDelete.image, id, res);
        let sheetSyncWarning = '';
        try {

        } catch (error) {
            console.error('Lỗi xóa thành viên khỏi Google Sheets:', error);
            sheetSyncWarning = ' Không thể xóa thành viên khỏi Google Sheets; hãy đồng bộ lên Sheets trước khi nạp dữ liệu từ Sheets.';
        }
        for (const previousMember of affectedMembers) {
            const updatedMember = updatedRelatedById.get(String(previousMember.id));
            if (updatedMember) {
                await logMemberChanges(req, previousMember, updatedMember);

            }
        }

        await logToDB(req, 'delete', `xóa thành viên: ${memberToDelete.full_name}`);
        res.json({ message: `Đã xóa thành viên "${memberToDelete.full_name}".${sheetSyncWarning}` });
    } catch (err) {
        console.error("Lỗi xóa thành viên:", err);
        res.status(500).json({ message: "Lỗi server khi xóa thành viên: " + err.message });
    }
};

async function cleanupPreviousMemberImage(previousMember, updatedMember, res) {
    if (previousMember.image && previousMember.image !== updatedMember.image) {
        await cleanupMemberImageIfUnused(previousMember.image, previousMember.id, res);
    }
}

async function cleanupMemberImageIfUnused(imageUrl, excludedMemberId, res) {
    const cloudName = cloudinary.config().cloud_name;
    const publicId = extractMemberImagePublicId(imageUrl, cloudName);
    if (!publicId) return;

    try {
        const stillReferenced = await Member.exists({
            id: { $ne: excludedMemberId },
            image: imageUrl
        });
        if (stillReferenced) return;

        // Giữ ảnh cũ nếu còn được nhật ký phiên bản tham chiếu để có thể khôi phục hồ sơ.
        const retainedByAudit = await MemberAudit.exists({
            $or: [
                { 'snapshots.before.image': imageUrl },
                { 'snapshots.after.image': imageUrl }
            ]
        });
        if (retainedByAudit) return;

        const result = await cloudinary.uploader.destroy(publicId);
        if (result.result !== 'ok' && result.result !== 'not found') {
            console.error(`Không thể xóa ảnh thành viên trên Cloudinary (${publicId}):`, result);
            res.set('X-Image-Cleanup-Warning', 'true');
        }
    } catch (error) {
        console.error(`Lỗi xóa ảnh thành viên trên Cloudinary (${publicId}):`, error);
        res.set('X-Image-Cleanup-Warning', 'true');
    }
}

const exportToCSV = async (req, res) => {
    try {
        const members = await Member.find().lean(); // .lean() for performance

        // Define headers based on user request, correcting typos
        const headers = [
            'id', 'full_name', 'gender', 'fid', 'mid', 'pid',
            'birth_date', 'death_date', 'is_live', 'branch',
            'generation', 'order', 'phone', 'address', 'job', 'note', 'image', 'biography'
        ];

        // Helper to escape commas, quotes, and newlines
        const escapeCsvValue = (value) => {
            if (value === null || value === undefined) {
                return '';
            }
            const strValue = String(value);
            if (strValue.includes(',') || strValue.includes('"') || strValue.includes('\n')) {
                return `"${strValue.replace(/"/g, '""')}"`;
            }
            return strValue;
        };

        // Create CSV content, starting with the header
        let csvContent = headers.join(',') + '\n';

        for (const member of members) {
            const row = headers.map(header => {
                let val = member[header];
                // --- FIX: Chuẩn hóa giới tính (Nam/Nữ) ---
                if (header === 'gender') {
                    const s = String(val || '').trim().toLowerCase();
                    if (s === 'nữ' || s === 'nu' || s === 'female' || s === 'f') val = 'Nữ';
                    else val = 'Nam';
                }
                
                // --- FIX: Chuẩn hóa trạng thái (1/0) ---
                if (header === 'is_live') {
                    if (val === undefined || val === null) val = true;
                    val = (val === true || val === 'true' || val === 1 || val === '1') ? '1' : '0';
                }

                return escapeCsvValue(val);
            });
            csvContent += row.join(',') + '\n';
        }

        res.header('Content-Type', 'text/csv; charset=utf-8');
        res.header('Content-Disposition', `attachment; filename="giapha_export_${new Date().toISOString().slice(0, 10)}.csv"`);
        res.send('\ufeff' + csvContent); // Add BOM for Excel to correctly open UTF-8
    } catch (error) {
        console.error('Lỗi khi xuất CSV:', error);
        res.status(500).json({ message: 'Lỗi server khi xuất file CSV: ' + error.message });
    }
};

// --- Logic Xuất ngược lên Google Sheets (Sync Up) ---
const exportToGoogleSheets = async (req, res) => {
    let sheetsStage = 'kết nối Google Sheets';
    try {
        if (!google) return res.status(500).json({ message: "Server thiếu thư viện 'googleapis'." });

        // 1. Kiểm tra cấu hình môi trường
        const SHEET_ID = String(req.clan?.googleSheets?.spreadsheetId || '').trim();
        const CLIENT_EMAIL = process.env.GOOGLE_CLIENT_EMAIL;
        let PRIVATE_KEY = process.env.GOOGLE_PRIVATE_KEY;
        if (PRIVATE_KEY) {
            if (PRIVATE_KEY.startsWith('"') && PRIVATE_KEY.endsWith('"')) PRIVATE_KEY = PRIVATE_KEY.slice(1, -1);
            PRIVATE_KEY = PRIVATE_KEY.replace(/\\n/g, '\n');
        }

        if (!SHEET_ID || !CLIENT_EMAIL || !PRIVATE_KEY) {
            return res.status(500).json({ 
                message: `Thiếu cấu hình: ${!SHEET_ID ? 'GOOGLE_SHEET_ID của dòng họ chưa được cấu hình ' : ''}${!CLIENT_EMAIL ? 'CLIENT_EMAIL ' : ''}${!PRIVATE_KEY ? 'PRIVATE_KEY' : ''}. Xem Terminal để biết chi tiết.` 
            });
        }

        // 2. Lấy dữ liệu từ MongoDB
        const members = await Member.find().select('-__v -_id').lean();
        if (members.length === 0) {
            return res.status(400).json({ message: 'Database trống, không có gì để đồng bộ.' });
        }
        const archiveItems = await ArchiveItem.find().select('-__v').lean();

        // 3. Xác thực Google Sheets bằng Service Account đã cấu hình.
        // Lưu ý: biến "auth" ở phạm vi file là middleware xác thực người dùng Express,
        // không phải GoogleAuth; không được truyền middleware đó vào google.sheets().
        const googleAuth = new google.auth.GoogleAuth({
            credentials: {
                client_email: CLIENT_EMAIL,
                private_key: PRIVATE_KEY
            },
            scopes: ['https://www.googleapis.com/auth/spreadsheets']
        });
        const sheets = google.sheets({ version: 'v4', auth: googleAuth });

        // Lấy sheetId và số cột hiện có để chủ động mở rộng grid trước khi ghi header mới.
        sheetsStage = 'kiểm tra cấu trúc và dung lượng cột hai sheet';
        const spreadsheetMeta = await sheets.spreadsheets.get({
            spreadsheetId: SHEET_ID,
            fields: 'sheets(properties(sheetId,title,gridProperties(columnCount)))'
        });
        const sheetPropertiesByTitle = new Map(
            (spreadsheetMeta.data.sheets || []).map(sheet => [sheet.properties.title, sheet.properties])
        );

        // Chỉ đồng bộ tại thao tác thủ công. Đọc header thực tế để ánh xạ theo tên cột.
        sheetsStage = 'đọc tiêu đề và dữ liệu hiện có trên hai sheet';
        const [dataResponse, dDataResponse] = await Promise.all([
            sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: 'Data!A:ZZ' }),
            sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: 'dData!A:ZZ' })
        ]);
        const dataValues = dataResponse.data.values || [];
        const dDataValues = dDataResponse.data.values || [];
        const originalDataHeaders = dataValues[0] || [];
        const originalDDataHeaders = dDataValues[0] || [];
        const initialDataMap = buildMemberSheetHeaderMap(originalDataHeaders, 'Data');
        const initialDDataMap = buildMemberSheetHeaderMap(originalDDataHeaders, 'dData');
        const dataRows = dataValues.slice(1);
        const dDataRows = dDataValues.slice(1);
        const dataIdentityRows = dataRows.map(row => [
            row[initialDataMap.id] ?? '',
            row[initialDataMap.full_name] ?? ''
        ]);
        const dDataIdentityRows = dDataRows.map(row => [
            row[initialDDataMap.id] ?? '',
            row[initialDDataMap.full_name] ?? ''
        ]);
        let groups;
        try {
            groups = classifyMembersBySheetIds(members, dataIdentityRows, dDataIdentityRows);
        } catch (error) {
            return res.status(409).json({
                message: `Đã dừng đồng bộ an toàn: ${error.message} Không có sheet nào bị thay đổi.`
            });
        }

        const dataMembers = orderMembersBySheetRows(groups.Data, dataIdentityRows);
        const dDataMembers = orderMembersBySheetRows(groups.dData, dDataIdentityRows);
        const schemaFields = Object.keys(Member.schema.paths || {});
        const dataHeaderPlan = extendMemberSheetHeaders(originalDataHeaders, dataMembers, 'Data', schemaFields);
        const dDataHeaderPlan = extendMemberSheetHeaders(originalDDataHeaders, dDataMembers, 'dData', schemaFields);
        const dataHeaders = dataHeaderPlan.headers;
        const dDataHeaders = dDataHeaderPlan.headers;
        const dataMap = buildMemberSheetHeaderMap(dataHeaders, 'Data');
        const dDataMap = buildMemberSheetHeaderMap(dDataHeaders, 'dData');
        const existingDataById = new Map(dataRows.map(row => [
            String(row[initialDataMap.id] ?? '').trim(), row
        ]));
        const existingDDataById = new Map(dDataRows.map(row => [
            String(row[initialDDataMap.id] ?? '').trim(), row
        ]));
        const rowsData = dataMembers.map(member =>
            getMemberSheetValues(member, 'Data', dataHeaders, dataMap,
                existingDataById.get(String(member.id).trim()) || [], schemaFields)
        );
        const rowsdData = dDataMembers.map(member =>
            getMemberSheetValues(member, 'dData', dDataHeaders, dDataMap,
                existingDDataById.get(String(member.id).trim()) || [], schemaFields)
        );
        const lastDataColumn = columnIndexToLetter(dataHeaders.length - 1);
        const lastDDataColumn = columnIndexToLetter(dDataHeaders.length - 1);
        const columnGrowthRequests = [];
        for (const [sheetName, headers] of [['Data', dataHeaders], ['dData', dDataHeaders]]) {
            const properties = sheetPropertiesByTitle.get(sheetName);
            if (!properties) throw new Error('Không tìm thấy sheet ' + sheetName + ' trong tệp Google Sheets.');
            const currentColumnCount = Number(properties.gridProperties?.columnCount || 0);
            if (headers.length > currentColumnCount) {
                columnGrowthRequests.push({
                    appendDimension: {
                        sheetId: properties.sheetId,
                        dimension: 'COLUMNS',
                        length: headers.length - currentColumnCount
                    }
                });
            }
        }
        if (columnGrowthRequests.length) {
            sheetsStage = 'mở rộng số cột vật lý của hai sheet';
            await sheets.spreadsheets.batchUpdate({
                spreadsheetId: SHEET_ID,
                requestBody: { requests: columnGrowthRequests }
            });
        }

        const updates = [];
        if (dataHeaderPlan.added.length) {
            updates.push({ range: `Data!A1:${lastDataColumn}1`, values: [dataHeaders] });
        }
        if (dDataHeaderPlan.added.length) {
            updates.push({ range: `dData!A1:${lastDDataColumn}1`, values: [dDataHeaders] });
        }
        if (rowsData.length) updates.push({ range: `Data!A2:${lastDataColumn}`, values: rowsData });
        if (rowsdData.length) updates.push({ range: `dData!A2:${lastDDataColumn}`, values: rowsdData });

        if (updates.length) {
            sheetsStage = 'mở rộng cột và ghi dữ liệu vào hai sheet';
            await sheets.spreadsheets.values.batchUpdate({
                spreadsheetId: SHEET_ID,
                requestBody: { valueInputOption: 'RAW', data: updates }
            });
        }

        const staleRanges = [];
        if (dataRows.length > rowsData.length) {
            staleRanges.push(`Data!A${rowsData.length + 2}:${lastDataColumn}${dataRows.length + 1}`);
        }
        if (dDataRows.length > rowsdData.length) {
            staleRanges.push(`dData!A${rowsdData.length + 2}:${lastDDataColumn}${dDataRows.length + 1}`);
        }
        if (staleRanges.length) {
            sheetsStage = 'xóa các dòng dữ liệu cũ dư ra trên hai sheet';
            await sheets.spreadsheets.values.batchClear({
                spreadsheetId: SHEET_ID,
                requestBody: { ranges: staleRanges }
            });
        }


        sheetsStage = 'đọc lại và xác minh dữ liệu sau sao lưu';
        const [verifiedDataResponse, verifiedDDataResponse] = await Promise.all([
            sheets.spreadsheets.values.get({
                spreadsheetId: SHEET_ID,
                range: `Data!A1:${lastDataColumn}`,
                valueRenderOption: 'UNFORMATTED_VALUE'
            }),
            sheets.spreadsheets.values.get({
                spreadsheetId: SHEET_ID,
                range: `dData!A1:${lastDDataColumn}`,
                valueRenderOption: 'UNFORMATTED_VALUE'
            })
        ]);
        const verifySheet = (sheetName, response, headers, members, headerMap, expectedRows) => {
            const values = response.data.values || [];
            const actualHeaders = values[0] || [];
            const actualHeaderMap = buildMemberSheetHeaderMap(actualHeaders, sheetName);
            for (const field of getMemberSheetFields(members, sheetName, schemaFields)) {
                if (headerMap[field] !== undefined && actualHeaderMap[field] === undefined) {
                    throw new Error(`Xác minh thất bại: sheet ${sheetName} thiếu cột ${field}.`);
                }
            }
            const actualRows = values.slice(1).filter(row => String(row[actualHeaderMap.id] ?? '').trim());
            if (actualRows.length !== members.length) {
                throw new Error(`Xác minh thất bại tại ${sheetName}: MongoDB có ${members.length} bản ghi nhưng Sheets đọc lại được ${actualRows.length}.`);
            }
            const actualById = new Map();
            for (const row of actualRows) {
                const id = String(row[actualHeaderMap.id] ?? '').trim();
                if (actualById.has(id)) throw new Error(`Xác minh thất bại: ID ${id} bị trùng trong sheet ${sheetName}.`);
                actualById.set(id, row);
            }
            for (let index = 0; index < members.length; index += 1) {
                const member = members[index];
                const id = String(member.id ?? '').trim();
                const actual = actualById.get(id);
                if (!actual) throw new Error(`Xác minh thất bại: thiếu ID ${id} trong sheet ${sheetName}.`);
                const expected = expectedRows[index] || [];
                for (const field of getMemberSheetFields([member], sheetName, schemaFields)) {
                    const column = actualHeaderMap[field];
                    if (column === undefined) continue;
                    const expectedValue = String(expected[headerMap[field]] ?? '');
                    const actualValue = String(actual[column] ?? '');
                    if (expectedValue !== actualValue) {
                        throw new Error(`Xác minh thất bại: dữ liệu ID ${id}, trường ${field} tại sheet ${sheetName} không khớp MongoDB.`);
                    }
                }
            }
        };
        verifySheet('Data', verifiedDataResponse, dataHeaders, dataMembers, dataMap, rowsData);
        verifySheet('dData', verifiedDDataResponse, dDataHeaders, dDataMembers, dDataMap, rowsdData);

        sheetsStage = `đồng bộ ${ARCHIVE_SHEET_NAME}`;
        await syncArchiveItemsToSheet(sheets, SHEET_ID, archiveItems);

        const sheetSourceById = new Map([
            ...dataMembers.map(member => [member.id, 'Data']),
            ...dDataMembers.map(member => [member.id, 'dData'])
        ]);
        await Member.bulkWrite(members.map(member => ({
            updateOne: {
                filter: { id: member.id },
                update: { $set: { sheet_source: sheetSourceById.get(member.id) } }
            }
        })), { ordered: true });

        await logToDB(req, 'update', `đồng bộ ${members.length} thành viên và ${archiveItems.length} tư liệu lên Google Sheets`);
        res.json({
            success: true,
            message: `Đã đồng bộ và xác minh ${dataMembers.length} dòng vào Data, ${dDataMembers.length} dòng vào dData và ${archiveItems.length} tư liệu vào sheet "${ARCHIVE_SHEET_NAME}". Cột mới: Data +${dataHeaderPlan.added.length}, dData +${dDataHeaderPlan.added.length}.`,
            verified: true,
            addedColumns: { Data: dataHeaderPlan.added, dData: dDataHeaderPlan.added },
            verifiedRecords: { Data: dataMembers.length, dData: dDataMembers.length }
        });

    } catch (error) {
        console.error('Google Sheets Export Error:', error);
        const statusCode = Number(error.code || error.response?.status);
        if (statusCode === 403) {
            const clientEmail = process.env.GOOGLE_CLIENT_EMAIL || 'chưa cấu hình GOOGLE_CLIENT_EMAIL';
            const googleError = error.response?.data?.error;
            const googleReasons = Array.isArray(googleError?.errors)
                ? googleError.errors.map(detail =>
                    [detail.reason, detail.location, detail.message].filter(Boolean).join(': ')
                ).filter(Boolean)
                : [];
            const googleDetails = googleReasons.length
                ? ` Chi tiết Google: ${googleReasons.join('; ')}.`
                : '';
            const permissionHint = sheetsStage === 'đọc tiêu đề và dữ liệu hiện có trên hai sheet'
                ? 'Không đọc được tệp. Kiểm tra GOOGLE_SHEET_ID, chia sẻ tệp Google Sheets cho đúng email Service Account và bảo đảm Google Sheets API đã bật trong project của Service Account.'
                : sheetsStage.includes('ghi dữ liệu') || sheetsStage.includes('mở rộng cột')
                    ? 'Google từ chối ghi dữ liệu hoặc mở rộng cột. Kiểm tra quyền Editor của Service Account và vùng được bảo vệ trên cả hai sheet.'
                    : `Google từ chối thao tác "${sheetsStage}". Kiểm tra quyền truy cập và cấu hình của sheet tương ứng.`;
            return res.status(403).json({
                message: `Google từ chối yêu cầu tại bước "${sheetsStage}". ${permissionHint} `
                    + `Email tài khoản dịch vụ hiện tại: "${clientEmail}". Chi tiết: ${error.message}.${googleDetails}`
            });
        }
        res.status(500).json({ message: 'Lỗi khi ghi lên Google Sheets: ' + error.message });
    }
};

const importSheets = async (req, res) => {
    const clean = (v) => v ? String(v).replace(/[^\w]/g, '').trim() : "";
    
    // Hàm hỗ trợ lấy dữ liệu linh hoạt
    const getCol = (row, keys, defaultValue = null) => {
        // row là object { normalized_header: value }
        for (const key of keys) {
            const searchKey = String(key).trim().toLowerCase().replace(/[\s_]+/g, '');
            if (row[searchKey] !== undefined && row[searchKey] !== null && String(row[searchKey]).trim() !== '') {
                return String(row[searchKey]).trim();
            }
        }
        return defaultValue;
    };

    const normalizeGender = (val) => {
        const s = (val || '').trim().toLowerCase();
        if (s === 'nữ' || s === 'nu' || s === 'female' || s === 'f' || s.includes('gái') || s.includes('bà') || s.includes('mẹ')) {
            return 'Nữ';
        }
        // Mặc định là "Nam" cho tất cả các trường hợp còn lại để đảm bảo dữ liệu hợp lệ.
        // Điều này xử lý các trường hợp: 'nam', 'male', chuỗi trống, hoặc các giá trị không xác định khác.
        return 'Nam';
    };

    try {
        if (!google) return res.status(500).json({ message: "Server thiếu thư viện 'googleapis'." });

        const SHEET_ID = String(req.clan?.googleSheets?.spreadsheetId || '').trim();
        const CLIENT_EMAIL = process.env.GOOGLE_CLIENT_EMAIL;
        let PRIVATE_KEY = process.env.GOOGLE_PRIVATE_KEY;
        if (PRIVATE_KEY) {
            if (PRIVATE_KEY.startsWith('"') && PRIVATE_KEY.endsWith('"')) PRIVATE_KEY = PRIVATE_KEY.slice(1, -1);
            PRIVATE_KEY = PRIVATE_KEY.replace(/\\n/g, '\n');
        }

        if (!SHEET_ID || !CLIENT_EMAIL || !PRIVATE_KEY) {
            return res.status(500).json({ message: 'Dòng họ chưa cấu hình Google Sheets riêng hoặc máy chủ chưa cấu hình Google Credentials.' });
        }

        const auth = new google.auth.GoogleAuth({
            credentials: { client_email: CLIENT_EMAIL, private_key: PRIVATE_KEY },
            scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
        });
        const sheets = google.sheets({ version: 'v4', auth });

        // Hàm đọc sheet
        const readSheet = async (sheetName) => {
            try {
                const res = await sheets.spreadsheets.values.get({
                    spreadsheetId: SHEET_ID,
                    range: `'${sheetName}'!A:Z`,
                    valueRenderOption: 'UNFORMATTED_VALUE',
                });
                const rows = res.data.values;
                if (!rows || rows.length < 2) return [];
                
                const headers = rows[0].map(h => h.toString().trim().toLowerCase().replace(/[\s_]+/g, ''));
                return rows.slice(1).map(row => {
                    const obj = {};
                    headers.forEach((header, index) => {
                        if (header) obj[header] = row[index] !== undefined ? row[index] : '';
                    });
                    return obj;
                });
            } catch (error) {
                throw new Error(`Không thể đọc sheet "${sheetName}": ${error.message}`);
            }
        };

        const [dataSheetRows, spouseRecords, existingBiographies] = await Promise.all([
            readSheet('Data'),
            readSheet('dData'),
            Member.find().select('id biography').lean()
        ]);
        const biographiesById = new Map(existingBiographies.map(member => [String(member.id), member.biography || '']));

        const allPeople = [
            ...dataSheetRows.filter(hasMemberIdentity).map(r => ({
                sheet_source: 'Data',
                id: getCol(r, ['id', 'mã', 'ma', 'code', 'stt', 'mã thành viên']) || ('M' + Date.now() + Math.random().toString(36).substr(2, 5)),
                fid: getCol(r, ['fid', 'father_id', 'cha', 'id cha', 'ma cha', 'mã cha', 'bố', 'id bố', 'mã bố', 'bo']),
                mid: getCol(r, ['mid', 'mother_id', 'mẹ', 'id mẹ', 'ma me', 'mã mẹ', 'ma mẹ']),
                // Sheet Data không có pid, nhưng nếu có thì vẫn đọc
                full_name: getCol(r, ['full_name', 'fullname', 'họ tên', 'tên', 'hoten', 'name']) || '',
                is_live: getCol(r, ['is_live', 'is_alive', 'alive', 'còn sống', 'con song'], '1') !== '0',
                gender: normalizeGender(getCol(r, ['gender', 'sex', 'giới tính', 'phái'])),
                birth_date: getCol(r, ['birth_date', 'birth', 'ngày sinh', 'ngay sinh', 'dob'], ''),
                death_date: getCol(r, ['death_date', 'death', 'ngày mất', 'ngay mat', 'dod'], ''),
                branch: getCol(r, ['branch', 'nhánh', 'chi'], 'Gốc'),
                address: getCol(r, ['address', 'adress', 'địa chỉ', 'dia chi'], ''),
                phone: getCol(r, ['phone', 'mobile', 'sđt', 'số điện thoại', 'tel'], ''),
                job: getCol(r, ['job', 'nghề nghiệp', 'nghe nghiep', 'công việc'], ''),
                biography: getCol(r, ['biography', 'life_story', 'lifestory', 'tiểu sử', 'tiểusử', 'tieusu', 'tiểu sử cuộc đời', 'tiểusửcuộcđời', 'tieusucuocdoi'], biographiesById.get(String(getCol(r, ['id', 'mã', 'ma', 'code', 'stt', 'mã thành viên']))) || ''),
                note: getCol(r, ['note', 'ghi chú', 'ghi chu', 'notes'], ''),
                image: getCol(r, ['image', 'photo', 'avatar', 'ảnh', 'anh', 'hình', 'hinh', 'url'], ''),
                generation: parseInt(getCol(r, ['generation', 'gen', 'đời', 'thế hệ'], 1)) || 1,
                order: parseInt(getCol(r, ['order', 'stt', 'thứ tự'], 1)) || 1,
                temp_id: `blood_${clean(r.id)}`
            })),
            ...spouseRecords.filter(hasMemberIdentity).map(r => ({
                sheet_source: 'dData',
                id: getCol(r, ['id', 'mã', 'ma', 'code', 'stt', 'mã thành viên']) || ('S' + Date.now() + Math.random().toString(36).substr(2, 5)),
                // Sheet dData có pid
                pid: getCol(r, ['pid', 'partner_id', 'vợ/chồng', 'id vợ/chồng', 'ma vo chong', 'mã vợ chồng']),
                full_name: getCol(r, ['full_name', 'fullname', 'họ tên', 'tên', 'hoten', 'name']) || '',
                is_live: getCol(r, ['is_live', 'is_alive', 'alive', 'còn sống', 'con song'], '1') !== '0',
                gender: normalizeGender(getCol(r, ['gender', 'sex', 'giới tính', 'phái'])),
                birth_date: getCol(r, ['birth_date', 'birth', 'ngày sinh', 'ngay sinh', 'dob'], ''),
                death_date: getCol(r, ['death_date', 'death', 'ngày mất', 'ngay mat', 'dod'], ''),
                branch: getCol(r, ['branch', 'nhánh', 'chi'], 'Gốc'),
                address: getCol(r, ['address', 'adress', 'địa chỉ', 'dia chi'], ''),
                phone: getCol(r, ['phone', 'mobile', 'sđt', 'số điện thoại', 'tel'], ''),
                job: getCol(r, ['job', 'nghề nghiệp', 'nghe nghiep', 'công việc'], ''),
                biography: getCol(r, ['biography', 'life_story', 'lifestory', 'tiểu sử', 'tiểusử', 'tieusu', 'tiểu sử cuộc đời', 'tiểusửcuộcđời', 'tieusucuocdoi'], biographiesById.get(String(getCol(r, ['id', 'mã', 'ma', 'code', 'stt', 'mã thành viên']))) || ''),
                note: getCol(r, ['note', 'ghi chú', 'ghi chu', 'notes'], ''),
                image: getCol(r, ['image', 'photo', 'avatar', 'ảnh', 'anh', 'hình', 'hinh', 'url'], ''),
                generation: parseInt(getCol(r, ['generation', 'gen', 'đời', 'thế hệ'], 1)) || 1,
                order: parseInt(getCol(r, ['order', 'stt', 'thứ tự'], 1)) || 1,
                temp_id: `spouse_${clean(r.id)}`
            }))
        ];

        const uniquePeople = validateReplacementMembers(allPeople);

        let replacedMemberCount = 0;
        let docs = [];
        const session = await mongoose.startSession();
        try {
            await session.withTransaction(async () => {
                replacedMemberCount = await Member.countDocuments({}).session(session);
                const existingMembers = await Member.find({ id: { $in: uniquePeople.map(person => person.id) } })
                    .select('id')
                    .session(session)
                    .lean();
                await Member.deleteMany({}, { session });
                docs = await Member.insertMany(uniquePeople, { session, ordered: true });
            });
        } finally {
            await session.endSession();
        }
        await logToDB(
            req,
            'update',
            `thay thế danh sách bằng dữ liệu Google Sheets (xóa ${replacedMemberCount} thành viên cũ, nạp ${docs.length} thành viên mới)`
        );
        res.json({ message: `Đã nạp thành công ${docs.length} thành viên từ Google Sheets!` });
    } catch (error) {
        console.error('Google Sheets Import Error:', error);
        res.status(500).json({ message: 'Lỗi khi nạp dữ liệu từ Google Sheets: ' + error.message });
    }
};

// --- PHÁT HIỆN THÀNH VIÊN CÓ KHẢ NĂNG TRÙNG LẶP ---
router.get('/members/duplicate-candidates', tenantAuth, adminOnly, async (req, res) => {
    try {
        const { findDuplicateMemberCandidates } = require('../utils/member-duplicates');
        const members = await Member.find()
            .select('id full_name gender birth_date death_date fid mid generation branch')
            .lean();
        const candidates = findDuplicateMemberCandidates(members);
        const summary = {
            high: candidates.filter(item => item.level === 'high').length,
            medium: candidates.filter(item => item.level === 'medium').length,
            low: candidates.filter(item => item.level === 'low').length
        };
        res.json({ success: true, total_members: members.length, total_pairs: candidates.length, summary, candidates });
    } catch (error) {
        console.error('Lỗi phát hiện thành viên trùng lặp:', error);
        res.status(500).json({ success: false, message: 'Không thể phân tích thành viên trùng lặp.' });
    }
});

// --- XEM TRƯỚC VÀ GỘP HỒ SƠ TRÙNG LẶP (CHỈ QUẢN TRỊ VIÊN) ---
router.post('/members/merge-preview', tenantAuth,adminOnly,async(req,res)=>{
 try{const keepId=String(req.body?.keepId||'').trim(),dropId=String(req.body?.dropId||'').trim();if(!keepId||!dropId||keepId===dropId)return res.status(400).json({success:false,message:'Hãy chọn hai hồ sơ khác nhau.'});
 const [members,maps,archives,timelines,requests]=await Promise.all([Member.find().lean(),MapFeature.find({member_ids:dropId}).select('member_ids').lean(),ArchiveItem.find({member_id:dropId}).select('member_id').lean(),MemberTimeline.find({member_id:dropId}).select('member_id').lean(),ContributionRequest.find({member_id:dropId}).select('member_id').lean()]);
 const byId=new Map(members.map(m=>[String(m.id),m])),keep=byId.get(keepId),drop=byId.get(dropId);if(!keep||!drop)return res.status(404).json({success:false,message:'Không tìm thấy một trong hai hồ sơ.'});
 res.json({success:true,preview:previewMemberMerge(keep,drop,members,maps,archives,timelines,requests)});
 }catch(e){console.error('Lỗi xem trước gộp hồ sơ:',e);res.status(500).json({success:false,message:'Không thể tạo bản xem trước gộp hồ sơ.'});}
});
router.post('/members/merge', tenantAuth,adminOnly,async(req,res)=>{
 const keepId=String(req.body?.keepId||'').trim(),dropId=String(req.body?.dropId||'').trim(),confirmName=String(req.body?.confirmName||'').trim();if(!keepId||!dropId||keepId===dropId)return res.status(400).json({success:false,message:'Hãy chọn hai hồ sơ khác nhau.'});
 const session=await mongoose.startSession();let result;
 try{await session.withTransaction(async()=>{
  const members=await Member.find().session(session).lean(),byId=new Map(members.map(m=>[String(m.id),m])),keep=byId.get(keepId),drop=byId.get(dropId);
  if(!keep||!drop){const e=new Error('Không tìm thấy một trong hai hồ sơ.');e.status=404;throw e;}if(confirmName!==String(drop.full_name||'').trim()){const e=new Error('Tên xác nhận không khớp với hồ sơ sẽ gộp.');e.status=400;throw e;}
  const [maps,archives,timelines,requests]=await Promise.all([MapFeature.find({member_ids:dropId}).select('member_ids').session(session).lean(),ArchiveItem.find({member_id:dropId}).select('member_id').session(session).lean(),MemberTimeline.find({member_id:dropId}).select('member_id').session(session).lean(),ContributionRequest.find({member_id:dropId}).select('member_id').session(session).lean()]);
  const preview=previewMemberMerge(keep,drop,members,maps,archives,timelines,requests);if(!preview.valid){const e=new Error('Không thể gộp an toàn do có xung đột quan hệ. Hãy xử lý cảnh báo trước.');e.status=409;e.preview=preview;throw e;}
  const changed=members.filter(p=>String(p.id)!==dropId&&['fid','mid','pid'].some(f=>String(p[f]||'')===dropId)),beforeById=new Map([[keepId,keep],[dropId,drop],...changed.map(p=>[String(p.id),p])]),keepUpdate={};
  for(const x of preview.fills)keepUpdate[x.field]=x.value;
  const aliases=[keep.other_names,drop.other_names,drop.full_name!==keep.full_name?drop.full_name:''].flatMap(v=>String(v||'').split(/[,;\n]/)).map(v=>v.trim()).filter(Boolean);
  const unique=[...new Map(aliases.filter(v=>v.toLocaleLowerCase('vi')!==String(keep.full_name||'').trim().toLocaleLowerCase('vi')).map(v=>[v.toLocaleLowerCase('vi'),v])).values()];if(unique.length)keepUpdate.other_names=unique.join('; ');
  for(const f of ['fid','mid'])if(!keep[f]&&drop[f])keepUpdate[f]=drop[f];
  const kp=String(keep.pid||''),dp=String(drop.pid||'');if(kp===dropId)keepUpdate.pid=dp&&dp!==keepId?dp:null;else if(!kp&&dp&&dp!==keepId)keepUpdate.pid=dp;if(drop.is_live===false&&keep.is_live!==false)keepUpdate.is_live=false;
  const updates=changed.map(p=>{const set={};for(const f of ['fid','mid','pid'])if(String(p[f]||'')===dropId)set[f]=f==='pid'&&String(p.id)===keepId?null:keepId;return{id:String(p.id),set};});
  if(updates.some(x=>x.set.fid&&x.set.mid&&x.set.fid===x.set.mid)){const e=new Error('Việc chuyển quan hệ sẽ làm một thành viên có cùng mã cha và mẹ.');e.status=409;throw e;}
  if(Object.keys(keepUpdate).length)await Member.updateOne({id:keepId},{$set:keepUpdate},{session,runValidators:true});for(const x of updates)if(Object.keys(x.set).length)await Member.updateOne({id:x.id},{$set:x.set},{session,runValidators:true});await Member.deleteOne({id:dropId},{session});
  const mapRows=await MapFeature.find({member_ids:dropId}).session(session);for(const row of mapRows){row.member_ids=[...new Set((row.member_ids||[]).map(id=>String(id)===dropId?keepId:String(id)))];await row.save({session});}
  await ArchiveItem.updateMany({member_id:dropId},{$set:{member_id:keepId}},{session});await MemberTimeline.updateMany({member_id:dropId},{$set:{member_id:keepId}},{session});await ContributionRequest.updateMany({member_id:dropId},{$set:{member_id:keepId,member_name:String(keep.full_name||'')}},{session});
  const afterRows=await Member.find({id:{$in:[...beforeById.keys()].filter(id=>id!==dropId)}}).session(session).lean(),afterById=new Map(afterRows.map(p=>[String(p.id),p])),snapshots=[...beforeById.entries()].map(([id,before])=>({member_id:id,before,after:id===dropId?null:(afterById.get(id)||null)})),updatedKeep=afterById.get(keepId)||{...keep,...keepUpdate};
  await MemberAudit.create([{action_type:'update',target_member_id:keepId,target_member_name:updatedKeep.full_name,summary:'Gộp hồ sơ ID '+dropId+' ('+drop.full_name+') vào ID '+keepId+'; chuyển '+changed.length+' hồ sơ liên quan, tư liệu, bản đồ, dòng thời gian và phiếu đóng góp.',actor_id:String(req.user?.id||''),actor_name:String(req.user?.username||'Không rõ'),actor_role:String(req.user?.role||'admin'),snapshots}],{session});
  result={keep:{id:keepId,full_name:updatedKeep.full_name},removed:{id:dropId,full_name:drop.full_name},movedReferences:preview.movedReferences,message:'Đã gộp hồ sơ. Google Sheets chưa được đồng bộ tự động; hãy kiểm tra và đồng bộ theo quy trình hiện tại.'};
 });await logToDB(req,'update','gộp hồ sơ thành viên '+dropId+' vào '+keepId);res.json({success:true,...result});
 }catch(e){console.error('Lỗi gộp hồ sơ thành viên:',e);res.status(e.status||500).json({success:false,message:e.message||'Không thể gộp hồ sơ.',...(e.preview?{preview:e.preview}:{})});}
 finally{await session.endSession();}
});

// --- DÒNG THỜI GIAN CUỘC ĐỜI THÀNH VIÊN ---
router.get('/members/:id/timeline', tenantAuth, async (req, res) => {
    try {
        const member = await Member.findOne({ id: String(req.params.id) }).lean();
        if (!member) return res.status(404).json({ success: false, message: 'Không tìm thấy thành viên.' });
        const members = await Member.find().select('id full_name birth_date death_date fid mid address').lean();
        const milestones = await MemberTimeline.find({ member_id: String(member.id) })
            .sort({ year: 1, sort_order: 1, createdAt: 1 }).lean();
        const derived = buildDerivedLifeEvents(member, members);
        const saved = milestones.map(item => ({
            id: String(item._id), year: item.year, title: item.title, body: item.body || '',
            sort_order: item.sort_order || 0, derived: false,
            created_at: item.createdAt || null
        }));
        const events = [...derived, ...saved].sort((a, b) =>
            a.year - b.year || (a.sort_order || 0) - (b.sort_order || 0)
        );
        res.json({ success: true, member: { id: member.id, full_name: member.full_name }, events });
    } catch (error) {
        console.error('Lỗi tải dòng thời gian thành viên:', error);
        res.status(500).json({ success: false, message: 'Không thể tải dòng thời gian.' });
    }
});

router.post('/members/:id/timeline', tenantAuth, async (req, res) => {
    try {
        const member = await Member.findOne({ id: String(req.params.id) });
        if (!member) return res.status(404).json({ success: false, message: 'Không tìm thấy thành viên.' });
        if (!canEditMember(req.user, member)) return res.status(403).json({ success: false, message: 'Bạn không có quyền cập nhật hồ sơ này.' });
        const year = Number(req.body.year);
        const title = String(req.body.title || '').trim();
        const body = String(req.body.body || '').trim();
        if (!Number.isInteger(year) || year < -3000 || year > 9999 || !title || title.length > 200 || body.length > 2000) {
            return res.status(400).json({ success: false, message: 'Năm, tiêu đề hoặc nội dung mốc thời gian không hợp lệ.' });
        }
        const milestone = await MemberTimeline.create({
            member_id: String(member.id), year, title, body,
            sort_order: Number.isInteger(Number(req.body.sort_order)) ? Number(req.body.sort_order) : 0,
            created_by: req.user?.username || req.user?.id || '',
            updated_by: req.user?.username || req.user?.id || ''
        });
        await logToDB(req, 'create', 'thêm mốc dòng thời gian "' + title + '" cho ' + member.full_name + ' (ID ' + member.id + ')');
        res.status(201).json({ success: true, event: { id: String(milestone._id), year, title, body, sort_order: milestone.sort_order, derived: false } });
    } catch (error) {
        console.error('Lỗi thêm mốc dòng thời gian:', error);
        res.status(500).json({ success: false, message: 'Không thể thêm mốc dòng thời gian.' });
    }
});

router.put('/members/:id/timeline/:milestoneId', tenantAuth, async (req, res) => {
    try {
        const member = await Member.findOne({ id: String(req.params.id) });
        if (!member) return res.status(404).json({ success: false, message: 'Không tìm thấy thành viên.' });
        if (!canEditMember(req.user, member)) return res.status(403).json({ success: false, message: 'Bạn không có quyền cập nhật hồ sơ này.' });
        const year = Number(req.body.year);
        const title = String(req.body.title || '').trim();
        const body = String(req.body.body || '').trim();
        if (!Number.isInteger(year) || year < -3000 || year > 9999 || !title || title.length > 200 || body.length > 2000) {
            return res.status(400).json({ success: false, message: 'Năm, tiêu đề hoặc nội dung mốc thời gian không hợp lệ.' });
        }
        const event = await MemberTimeline.findOneAndUpdate(
            { _id: req.params.milestoneId, member_id: String(member.id) },
            { $set: { year, title, body, updated_by: req.user?.username || req.user?.id || '' } },
            { new: true, runValidators: true }
        ).lean();
        if (!event) return res.status(404).json({ success: false, message: 'Không tìm thấy mốc thời gian.' });
        await logToDB(req, 'update', 'sửa mốc dòng thời gian "' + title + '" của ' + member.full_name + ' (ID ' + member.id + ')');
        res.json({ success: true });
    } catch (error) {
        console.error('Lỗi sửa mốc dòng thời gian:', error);
        res.status(500).json({ success: false, message: 'Không thể sửa mốc dòng thời gian.' });
    }
});

router.delete('/members/:id/timeline/:milestoneId', tenantAuth, async (req, res) => {
    try {
        const member = await Member.findOne({ id: String(req.params.id) });
        if (!member) return res.status(404).json({ success: false, message: 'Không tìm thấy thành viên.' });
        if (!canEditMember(req.user, member)) return res.status(403).json({ success: false, message: 'Bạn không có quyền cập nhật hồ sơ này.' });
        const event = await MemberTimeline.findOneAndDelete({ _id: req.params.milestoneId, member_id: String(member.id) });
        if (!event) return res.status(404).json({ success: false, message: 'Không tìm thấy mốc thời gian.' });
        await logToDB(req, 'delete', 'xóa mốc dòng thời gian "' + event.title + '" của ' + member.full_name + ' (ID ' + member.id + ')');
        res.json({ success: true });
    } catch (error) {
        console.error('Lỗi xóa mốc dòng thời gian:', error);
        res.status(500).json({ success: false, message: 'Không thể xóa mốc dòng thời gian.' });
    }
});

// --- Định nghĩa Routes ---

// Lấy danh sách thành viên (Có thể để công khai hoặc bảo vệ tùy bạn)
router.get('/members/diagnostics', tenantAuth, adminOnly, getGenealogyDiagnostics);
router.get('/members/diagnostics.csv', tenantAuth, adminOnly, exportGenealogyDiagnostics);
router.get('/members/relationship', tenantAuth, async (req, res) => {
    const firstId = typeof req.query.firstId === 'string' ? req.query.firstId.trim() : '';
    const secondId = typeof req.query.secondId === 'string' ? req.query.secondId.trim() : '';
    if (!firstId || !secondId || firstId.length > 160 || secondId.length > 160) {
        return res.status(400).json({
            success: false,
            message: 'Hãy chọn hai thành viên hợp lệ để tra cứu.'
        });
    }

    try {
        const members = await Member.find()
            .select('id full_name gender generation order branch fid mid birth_date birth_calendar birth_lunar_year birth_lunar_month birth_lunar_day birth_lunar_is_leap')
            .lean();
        const result = findRelationship(firstId, secondId, members);
        if (result.status === 'member-not-found') {
            return res.status(404).json({
                success: false,
                message: 'Không tìm thấy một trong hai thành viên đã chọn.'
            });
        }
        res.json({ success: true, ...result });
    } catch (error) {
        console.error('Lỗi tra cứu quan hệ giữa hai thành viên:', error);
        res.status(500).json({
            success: false,
            message: 'Không thể tra cứu quan hệ lúc này.'
        });
    }
});
router.use('/map', mapRouter);

router.get('/members', tenantAuth, getMembers);

// Thêm thành viên mới (Cần đăng nhập)
router.post(
    '/members', tenantAuth,
    authorizeMemberCreate,
    uploadMemberPhoto.single('image'),
    validateCreatedMemberBranch,
    createMember
);

// Cập nhật thành viên (Sửa)
router.put(
    '/members/:id', tenantAuth,
    authorizeMemberEdit,
    uploadMemberPhoto.single('image'),
    validateEditedMemberBranch,
    updateMember
);

router.post(
    '/members/:id/image', tenantAuth,
    authorizeMemberEdit,
    uploadMemberPhoto.single('image'),
    updateMemberImage
);

// Xóa thành viên
router.delete('/members/:id', tenantAuth, authorizeMemberEdit, deleteMember);

// Import Google Sheets
router.post('/import-sheets', tenantAuth, adminOnly, importSheets);

// Export to Google Sheets (Sync Up)
router.post('/export-sheets', tenantAuth, adminOnly, exportToGoogleSheets);

// THÊM MỚI: Route để xuất dữ liệu ra file CSV
router.get('/export-csv', tenantAuth, adminOnly, exportToCSV);

// Export family data in GEDCOM format
router.get('/export-gedcom', tenantAuth, adminOnly, exportToGEDCOM);

// THÊM MỚI: Route để import từ file CSV do người dùng tải lên
router.post('/import-csv', tenantAuth, adminOnly, uploadFile.single('csvfile'), async (req, res) => {
    // 'csvfile' phải khớp với tên field trong FormData ở frontend
    if (!req.file) {
        return res.status(400).json({ message: 'Vui lòng tải lên một file CSV.' });
    }

    const filePath = req.file.path;

    try {
        // Gọi hàm importCSV từ utils/importers.js đã có sẵn
        const result = await importCSV(filePath);
        let message = `Nhập dữ liệu thành công! Đã thêm/cập nhật ${result.total} thành viên.`;
        if (result.orphans > 0) {
            message += `\n\n⚠️ Cảnh báo: Phát hiện ${result.orphans} thành viên không có liên kết cha/mẹ. Vui lòng kiểm tra lại các cột 'fid' và 'mid' trong file CSV.`;
        }
        res.json({ message });
    } catch (error) {
        console.error('Lỗi khi import CSV:', error);
        res.status(500).json({ message: 'Lỗi xử lý file CSV: ' + error.message });
    } finally {
        // Xóa file tạm sau khi xử lý xong để dọn dẹp server
        fs.unlink(filePath, (err) => {
            if (err) console.error("Lỗi xóa file tạm:", err);
        });
    }
});


router.post('/validate-gedcom', tenantAuth, adminOnly, uploadFile.single('gedcomfile'), async (req, res) => {
    if (!req.file) return res.status(400).json({ success: false, message: 'Vui lòng tải lên một tệp GEDCOM.' });
    const filePath = req.file.path;
    try {
        const parsed = parseGedcom(fs.readFileSync(filePath, 'utf8'));
        const generations = {};
        let missingParentLinks = 0;
        for (const member of parsed.members) {
            const key = String(member.generation);
            generations[key] = (generations[key] || 0) + 1;
            if (Number(member.generation) > 1 && !member.fid && !member.mid) missingParentLinks++;
        }
        return res.json({
            success: true,
            total: parsed.members.length,
            familyRelationships: parsed.members.filter(member => member.fid || member.mid || member.pid).length,
            generations,
            missingParentLinks,
            message: 'Tệp GEDCOM đã qua kiểm tra cấu trúc và dữ liệu cơ bản.'
        });
    } catch (error) {
        return res.status(400).json({ success: false, message: 'Tệp GEDCOM không hợp lệ: ' + error.message });
    } finally {
        fs.unlink(filePath, err => { if (err) console.error('Lỗi xóa tệp GEDCOM tạm:', err); });
    }
});

router.post('/import-gedcom', tenantAuth, adminOnly, uploadFile.single('gedcomfile'), async (req, res) => {
    if (!req.file) return res.status(400).json({ message: 'Vui lòng tải lên một tệp GEDCOM (.ged hoặc .gedcom).' });
    const filePath = req.file.path;
    try {
        const result = await importGedcom(filePath, { clanId: req.clan?._id });
        let message = 'Nhập GEDCOM thành công! Đã thêm/cập nhật ' + result.total + ' thành viên.';
        if (result.orphans) message += '\nCảnh báo: Có ' + result.orphans + ' thành viên thuộc đời trên 1 chưa có liên kết cha/mẹ.';
        return res.json({ success: true, message, ...result });
    } catch (error) {
        console.error('Lỗi khi import GEDCOM:', error);
        return res.status(400).json({ success: false, message: 'Không thể nhập GEDCOM: ' + error.message });
    } finally {
        fs.unlink(filePath, err => { if (err) console.error('Lỗi xóa tệp GEDCOM tạm:', err); });
    }
});

module.exports = router;
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ArchiveItem = require('../models/ArchiveItem');
const Member = require('../models/Member');
const auth = require('../middleware/auth');
const tenantAuth = auth.tenantAuth;
const { cloudinary } = require('../middleware/cloudinary');
const { canEditMember } = require('../utils/member-permissions');
const { archiveCategories, sanitizeArchiveFilename, validateArchiveFile } = require('../utils/archive-files');
const { generateArchiveId } = require('../utils/archive-id');

const router = express.Router();
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024, files: 1 }
});

const isAdminOrOwner = user => user.role === 'admin' || user.role === 'owner';
const hasArchiveEditAccess = user => isAdminOrOwner(user) || Boolean(user.inputBranch);

function cleanText(value, maxLength) {
    const text = String(value || '').trim();
    if (text.length > maxLength) {
        const error = new Error(`Một trường tư liệu vượt quá giới hạn ${maxLength} ký tự.`);
        error.status = 400;
        throw error;
    }
    return text;
}

function requireArchiveEdit(req, res, next) {
    if (!hasArchiveEditAccess(req.user)) {
        return res.status(403).json({ success: false, message: 'Bạn không có quyền quản lý tư liệu.' });
    }
    next();
}

function getArchiveMetadata(body) {
    const category = cleanText(body.category, 40) || 'other';
    if (!archiveCategories.includes(category)) {
        const error = new Error('Danh mục tư liệu không hợp lệ.');
        error.status = 400;
        throw error;
    }

    return {
        title: cleanText(body.title, 160),
        description: cleanText(body.description, 3000),
        category,
        period: cleanText(body.period, 120),
        generation: cleanText(body.generation, 80),
        branch: cleanText(body.branch, 80),
        member_id: cleanText(body.member_id, 80)
    };
}

async function checkMetadataAccess(user, metadata) {
    let member;
    if (metadata.member_id) {
        member = await Member.findOne({ id: metadata.member_id }).select('id branch').lean();
        if (!member) return { status: 400, message: 'Không tìm thấy thành viên được gắn với tư liệu.' };
        if (!canEditMember(user, member)) {
            return { status: 403, message: 'Bạn không có quyền quản lý tư liệu gắn với thành viên này.' };
        }
        if (!metadata.branch) metadata.branch = String(member.branch || '');
    }

    if (user.inputBranch && !isAdminOrOwner(user)
        && String(metadata.branch) !== String(user.inputBranch)) {
        return { status: 403, message: 'Bạn chỉ có thể quản lý tư liệu thuộc phái được phân công.' };
    }

    return null;
}

function uploadToCloudinary(file, fileType, clanId) {
    if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
        const error = new Error('Máy chủ chưa cấu hình Cloudinary để lưu tư liệu.');
        error.status = 503;
        return Promise.reject(error);
    }
    const resourceType = fileType.startsWith('video/') ? 'video' : 'auto';
    const publicId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream({
            folder: clanId ? `family-platform/${String(clanId)}/archive` : 'family-app/archive',
            public_id: publicId,
            resource_type: resourceType,
            overwrite: false,
            filename_override: sanitizeArchiveFilename(file.originalname)
        }, (error, result) => {
            if (error) return reject(error);
            resolve(result);
        });
        stream.end(file.buffer);
    });
}

async function destroyCloudinaryFile(item) {
    if (!item.cloudinary_public_id) return;
    await cloudinary.uploader.destroy(item.cloudinary_public_id, {
        resource_type: item.cloudinary_resource_type || 'raw',
        invalidate: true
    });
}

async function createUniqueArchiveId() {
    for (let attempt = 0; attempt < 20; attempt++) {
        const shortId = generateArchiveId();
        const existing = await ArchiveItem.exists({ short_id: shortId });
        if (!existing) return shortId;
    }
    throw new Error('Không thể tạo mã tư liệu duy nhất.');
}

router.get('/', tenantAuth, async (req, res) => {
    try {
        const items = await ArchiveItem.find()
            .select('-cloudinary_public_id -cloudinary_resource_type -author')
            .sort({ created_at: -1 })
            .lean();
        res.json({ success: true, items });
    } catch (error) {
        console.error('Lỗi tải kho tư liệu dòng họ:', error);
        res.status(500).json({ success: false, message: 'Không thể tải kho tư liệu.' });
    }
});

router.post('/', tenantAuth, requireArchiveEdit, upload.single('file'), async (req, res) => {
    let uploadedFile;
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'Vui lòng chọn tệp tư liệu.' });
        }
        const fileValidation = validateArchiveFile(req.file);
        if (!fileValidation.valid) {
            return res.status(400).json({ success: false, message: fileValidation.message });
        }
        const metadata = getArchiveMetadata(req.body);
        if (!metadata.title) {
            return res.status(400).json({ success: false, message: 'Tên tư liệu là bắt buộc.' });
        }
        const accessError = await checkMetadataAccess(req.user, metadata);
        if (accessError) return res.status(accessError.status).json({ success: false, message: accessError.message });

        uploadedFile = await uploadToCloudinary(req.file, fileValidation.mimeType, req.clan?._id);
        const item = await ArchiveItem.create({
            ...metadata,
            short_id: await createUniqueArchiveId(),
            file_url: uploadedFile.secure_url,
            file_name: sanitizeArchiveFilename(req.file.originalname),
            file_type: fileValidation.mimeType,
            file_size: req.file.size,
            cloudinary_public_id: uploadedFile.public_id,
            cloudinary_resource_type: uploadedFile.resource_type,
            author: req.user.id
        });
        const responseItem = item.toObject();
        delete responseItem.cloudinary_public_id;
        delete responseItem.cloudinary_resource_type;
        res.status(201).json({ success: true, item: responseItem });
    } catch (error) {
        if (uploadedFile?.public_id) {
            try {
                await cloudinary.uploader.destroy(uploadedFile.public_id, {
                    resource_type: uploadedFile.resource_type,
                    invalidate: true
                });
            } catch (cleanupError) {
                console.error('Không thể dọn tệp tư liệu sau khi lưu thất bại:', cleanupError);
            }
        }
        console.error('Lỗi thêm tư liệu dòng họ:', error);
        res.status(error.status || 500).json({
            success: false,
            message: error.status ? error.message : 'Không thể lưu tư liệu.'
        });
    }
});

router.put('/:id', tenantAuth, requireArchiveEdit, upload.single('file'), async (req, res) => {
    let uploadedFile;
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ success: false, message: 'Mã tư liệu không hợp lệ.' });
        }
        if (req.file) {
            const fileValidation = validateArchiveFile(req.file);
            if (!fileValidation.valid) {
                return res.status(400).json({ success: false, message: fileValidation.message });
            }
            req.archiveFileValidation = fileValidation;
        }

        const item = await ArchiveItem.findById(req.params.id);
        if (!item) return res.status(404).json({ success: false, message: 'Không tìm thấy tư liệu.' });
        if (!item.short_id) item.short_id = await createUniqueArchiveId();
        if (!isAdminOrOwner(req.user) && !canEditMember(req.user, { branch: item.branch })) {
            return res.status(403).json({ success: false, message: 'Bạn không có quyền sửa tư liệu này.' });
        }

        const metadata = getArchiveMetadata(req.body);
        if (!metadata.title) {
            return res.status(400).json({ success: false, message: 'Tên tư liệu là bắt buộc.' });
        }
        const accessError = await checkMetadataAccess(req.user, metadata);
        if (accessError) return res.status(accessError.status).json({ success: false, message: accessError.message });

        if (req.file) uploadedFile = await uploadToCloudinary(req.file, req.archiveFileValidation.mimeType, req.clan?._id);
        const previousFile = {
            cloudinary_public_id: item.cloudinary_public_id,
            cloudinary_resource_type: item.cloudinary_resource_type
        };
        Object.assign(item, metadata, { updated_at: new Date() });
        if (uploadedFile) {
            item.file_url = uploadedFile.secure_url;
            item.file_name = sanitizeArchiveFilename(req.file.originalname);
            item.file_type = req.archiveFileValidation.mimeType;
            item.file_size = req.file.size;
            item.cloudinary_public_id = uploadedFile.public_id;
            item.cloudinary_resource_type = uploadedFile.resource_type;
        }
        await item.save();
        if (uploadedFile) {
            try {
                await destroyCloudinaryFile(previousFile);
            } catch (cleanupError) {
                console.error('Không thể dọn tệp tư liệu cũ sau khi thay thế:', cleanupError);
            }
        }
        const responseItem = item.toObject();
        delete responseItem.cloudinary_public_id;
        delete responseItem.cloudinary_resource_type;
        res.json({ success: true, item: responseItem });
    } catch (error) {
        if (uploadedFile?.public_id) {
            try {
                await cloudinary.uploader.destroy(uploadedFile.public_id, {
                    resource_type: uploadedFile.resource_type,
                    invalidate: true
                });
            } catch (cleanupError) {
                console.error('Không thể dọn tệp tư liệu sau khi cập nhật thất bại:', cleanupError);
            }
        }
        console.error('Lỗi cập nhật tư liệu dòng họ:', error);
        res.status(error.status || 500).json({
            success: false,
            message: error.status ? error.message : 'Không thể cập nhật tư liệu.'
        });
    }
});

router.delete('/:id', tenantAuth, requireArchiveEdit, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ success: false, message: 'Mã tư liệu không hợp lệ.' });
        }
        const item = await ArchiveItem.findById(req.params.id);
        if (!item) return res.status(404).json({ success: false, message: 'Không tìm thấy tư liệu.' });
        if (!isAdminOrOwner(req.user) && !canEditMember(req.user, { branch: item.branch })) {
            return res.status(403).json({ success: false, message: 'Bạn không có quyền xóa tư liệu này.' });
        }

        await destroyCloudinaryFile(item);
        await item.deleteOne();
        res.json({ success: true });
    } catch (error) {
        console.error('Lỗi xóa tư liệu dòng họ:', error);
        res.status(500).json({ success: false, message: 'Không thể xóa tư liệu.' });
    }
});

module.exports = router;

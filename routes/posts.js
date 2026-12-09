const express = require('express');
const router = express.Router();
const Post = require('../models/Post');
const auth = require('../middleware/auth');
const tenantAuth = auth.tenantAuth; // Sử dụng middleware xác thực có sẵn
const mongoose = require('mongoose');
const { uploadPostPhoto } = require('../middleware/upload');
const { normalizeImagePath } = require('../utils/image-path');
const { cloudinary } = require('../middleware/cloudinary');
const {
    replaceInlineBase64Images,
    getCloudinaryUploadUrl,
    formatPostActivityValue,
    redactBase64ImagesInActivity,
    isLegacyBase64Image
} = require('../utils/post-image');

async function resolvePostContentImages(content, files = {}) {
    let resolvedContent = String(content || '');
    const images = Array.isArray(files.contentImages) ? files.contentImages : [];
    const markerPattern = /__POST_IMAGE_UPLOAD_([0-9]+)__/g;
    const indexes = [...resolvedContent.matchAll(markerPattern)].map(match => Number(match[1]));
    for (const index of [...new Set(indexes)]) {
        const file = images[index];
        if (!file) throw new Error('Thiếu tệp ảnh nội dung bài viết ở vị trí ' + (index + 1));
        resolvedContent = resolvedContent.split('__POST_IMAGE_UPLOAD_' + index + '__').join(getCloudinaryUploadUrl(file));
    }
    if (/data:image[^;]+;base64,/i.test(resolvedContent)) throw new Error('Nội dung còn chứa ảnh Base64. Vui lòng tải lại ảnh bằng chức năng đính kèm ảnh.');
    return resolvedContent;
}
const serializePost = post => {
    const postData = typeof post.toObject === 'function' ? post.toObject() : { ...post };
    postData.image = normalizeImagePath(postData.image);
    if (isLegacyBase64Image(postData.image)) postData.image = '';
    postData.content = redactBase64ImagesInActivity(postData.content);
    return postData;
};

const migrateLegacyPostImages = async post => {
    let changed = false;
    const uploadLegacyImage = dataUrl => cloudinary.uploader.upload(dataUrl, {
        folder: 'family-app/posts',
        resource_type: 'image',
        transformation: [{ width: 1024, height: 1024, crop: 'limit' }]
    });

    if (isLegacyBase64Image(post.image)) {
        const uploaded = await uploadLegacyImage(post.image);
        const secureUrl = String(uploaded?.secure_url || '').trim();
        if (!/^https:\/\/res\.cloudinary\.com\//i.test(secureUrl)) {
            throw new Error('Không thể chuyển ảnh bài viết cũ lên Cloudinary.');
        }
        post.image = secureUrl;
        changed = true;
    }

    const migratedContent = await replaceInlineBase64Images(post.content, uploadLegacyImage);
    if (migratedContent !== String(post.content || '')) {
        post.content = migratedContent;
        changed = true;
    }

    if (changed) {
        if (typeof post.save === 'function') {
            await post.save();
        } else {
            await Post.updateOne({ _id: post._id }, { $set: { image: post.image, content: post.content } });
        }
    }
    return post;
};

// --- Activity Model & Helper (Thêm để ghi log) ---
const ActivitySchema = new mongoose.Schema({
    actor_name: String,
    actor_role: String,
    action_type: { type: String, enum: ['create', 'update', 'delete'] },
    description: String,
    created_at: { type: Date, default: Date.now }
});
const Activity = mongoose.models.Activity || mongoose.model('Activity', ActivitySchema);

async function logToDB(req, type, description) {
    try {
        const name = (req.user && req.user.username) ? req.user.username : 'Unknown';
        const role = (req.user && req.user.role) ? req.user.role : 'viewer';
        const actorPhrase = `${name} đã `;
        const actorPrefix = `${name.toLocaleLowerCase('vi') === 'admin' ? 'Admin' : name} đã `;
        const loggedDescription = description.toLocaleLowerCase('vi').startsWith(actorPhrase.toLocaleLowerCase('vi'))
            ? `${actorPrefix}${description.slice(actorPhrase.length)}`
            : `${actorPrefix}${description}`;
        await Activity.create({ actor_name: name, actor_role: role, action_type: type, description: loggedDescription });
    } catch (e) {
        console.error("Logging failed:", e.message);
    }
}

const postActivityFields = [
    ['title', 'tiêu đề'],
    ['content', 'nội dung'],
    ['category', 'danh mục'],
    ['is_pinned', 'trạng thái ghim'],
    ['image', 'ảnh']
];

const formatPostValue = (field, value) => formatPostActivityValue(field, value);

const describePostChanges = (before, after) => postActivityFields
    .filter(([field]) => {
        const oldValue = field === 'is_pinned' ? Boolean(before[field]) : String(before[field] || '');
        const newValue = field === 'is_pinned' ? Boolean(after[field]) : String(after[field] || '');
        return oldValue !== newValue;
    })
    .map(([field, label]) =>
        `đổi ${label} từ ${formatPostValue(field, before[field])} sang ${formatPostValue(field, after[field])}`
    );

const describePostDetails = post => postActivityFields
    .filter(([field]) => field === 'is_pinned' || (post[field] != null && String(post[field]).trim() !== ''))
    .map(([field, label]) => `${label}: ${formatPostValue(field, post[field])}`)
    .join('; ');

// 1. Lấy tất cả bài viết
router.get('/', tenantAuth, async (req, res) => {
    try {
        // Sắp xếp: Ghim lên đầu, sau đó đến ngày tạo mới nhất
        const posts = await Post.find()
            .select('_id title content category image is_pinned created_at updated_at')
            .sort({ is_pinned: -1, created_at: -1 })
            .lean();

        const migratedPosts = await Promise.all(posts.map(migrateLegacyPostImages));
        const postCards = migratedPosts.map((post, index) => {
            const excerptLength = index === 0 && post.is_pinned ? 300 : 120;
            const postData = {
                ...post,
                image: normalizeImagePath(post.image),
                content: String(post.content || '').slice(0, excerptLength + 1)
            };
            return postData;
        });

        res.json({ success: true, posts: postCards });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 2. Tạo bài viết mới
router.post('/', tenantAuth, uploadPostPhoto.fields([{ name: 'image', maxCount: 1 }, { name: 'contentImages', maxCount: 10 }]), async (req, res) => {
    try {
        // Kiểm tra quyền: Chỉ Admin/Owner mới được đăng bài
        if (req.user.role !== 'admin' && req.user.role !== 'owner') {
            return res.status(403).json({ success: false, message: 'Bạn không có quyền đăng bài viết.' });
        }

        const { title, content, category, is_pinned } = req.body;
        let imagePath = '';

        if (!title || !content) {
            return res.status(400).json({ success: false, message: 'Tiêu đề và nội dung là bắt buộc' });
        }

        if (req.files?.image?.[0]) {
            imagePath = getCloudinaryUploadUrl(req.files.image[0]);
        }

        const newPost = new Post({
            title,
            content: await resolvePostContentImages(content, req.files),
            category: category || 'announcement',
            is_pinned: is_pinned || false,
            image: imagePath,
            author: req.user.id // Lấy ID user từ token (middleware auth)
        });

        await newPost.save();
        await logToDB(req, 'create', `đăng bài viết: ${title} (${describePostDetails(newPost)})`);
        res.status(201).json({ success: true, message: 'Đã tạo bài viết', post: serializePost(newPost) });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 3. Lấy chi tiết 1 bài viết
router.get('/:id', tenantAuth, async (req, res) => {
    try {
        const post = await Post.findById(req.params.id)
            .select('_id title content category image is_pinned created_at updated_at');
        if (!post) return res.status(404).json({ success: false, message: 'Không tìm thấy bài viết' });
        await migrateLegacyPostImages(post);
        res.json({ success: true, post: serializePost(post) });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 4. Cập nhật bài viết
router.put('/:id', tenantAuth, uploadPostPhoto.fields([{ name: 'image', maxCount: 1 }, { name: 'contentImages', maxCount: 10 }]), async (req, res) => {
    try {
        const { title, content, category, is_pinned } = req.body;
        const post = await Post.findById(req.params.id);

        if (!post) return res.status(404).json({ success: false, message: 'Không tìm thấy bài viết' });

        // Kiểm tra quyền: Chỉ tác giả hoặc admin (nếu có role) mới được sửa
        // Ở đây tạm thời chỉ kiểm tra tác giả
        // Bổ sung: Admin/Owner luôn có quyền sửa
        if ((post.author && post.author.toString() !== req.user.id) && (req.user.role !== 'admin' && req.user.role !== 'owner')) {
             return res.status(403).json({ success: false, message: 'Bạn không có quyền sửa bài viết này' });
        }
        
        await migrateLegacyPostImages(post);
        let imagePath = post.image;
        if (req.files?.image?.[0]) {
            imagePath = getCloudinaryUploadUrl(req.files.image[0]);
        }

        const before = post.toObject();
        post.title = title || post.title;
        post.content = content !== undefined ? await resolvePostContentImages(content, req.files) : post.content;
        post.category = category || post.category;
        post.is_pinned = is_pinned !== undefined ? is_pinned : post.is_pinned;
        post.image = imagePath;
        post.updated_at = Date.now();

        await post.save();
        const changes = describePostChanges(before, post);
        if (changes.length > 0) {
            await logToDB(req, 'update', `cập nhật bài viết: ${post.title} (${changes.join('; ')})`);
        }
        res.json({ success: true, message: 'Cập nhật thành công', post: serializePost(post) });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 5. Xóa bài viết
router.delete('/:id', tenantAuth, async (req, res) => {
    try {
        const post = await Post.findById(req.params.id);
        if (!post) return res.status(404).json({ success: false, message: 'Không tìm thấy bài viết' });
        const postTitle = post.title;

        // Kiểm tra quyền
        // Bổ sung: Admin/Owner luôn có quyền xóa
        if ((post.author && post.author.toString() !== req.user.id) && (req.user.role !== 'admin' && req.user.role !== 'owner')) {
            return res.status(403).json({ success: false, message: 'Bạn không có quyền xóa bài viết này' });
        }

        await Post.findByIdAndDelete(req.params.id);
        await logToDB(req, 'delete', `xóa bài viết: ${postTitle}`);
        res.json({ success: true, message: 'Đã xóa bài viết' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

module.exports = router;
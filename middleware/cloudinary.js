const cloudinary = require('cloudinary').v2;
const { CloudinaryStorage } = require('multer-storage-cloudinary');
const { createMemberImagePublicId } = require('../utils/cloudinary-member-image');

// Cấu hình Cloudinary từ biến môi trường
cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true
});

// Cấu hình storage cho ảnh thành viên
const memberStorage = new CloudinaryStorage({
    cloudinary: cloudinary,
    params: async req => {
        return {
            folder: req.clan?._id ? `family-platform/${String(req.clan._id)}/members` : 'family-app/members',
            public_id: createMemberImagePublicId({
                fullName: req.body?.full_name || req.memberToEdit?.full_name,
                generation: req.body?.generation || req.memberToEdit?.generation,
                branch: req.body?.branch || req.memberToEdit?.branch
            }),
            overwrite: false,
            format: 'jpg', // Tự động chuyển đổi mọi định dạng ảnh sang JPG để tối ưu
            transformation: [{ width: 400, height: 400, crop: "fill", gravity: "face" }] // Tự động resize và crop vào khuôn mặt
        };
    },
});

// Cấu hình storage cho ảnh bài viết
const postStorage = new CloudinaryStorage({
    cloudinary: cloudinary,
    params: async req => ({
        folder: req.clan?._id ? `family-platform/${String(req.clan._id)}/posts` : 'family-app/posts', // Thư mục lưu ảnh bài viết
        allowed_formats: ['jpeg', 'jpg', 'png'],
        resource_type: 'image',
        transformation: [{ width: 1024, height: 1024, crop: 'limit' }]
    }),
});

module.exports = {
    cloudinary,
    memberStorage,
    postStorage
};
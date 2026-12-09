require('dotenv').config();
const mongoose = require('mongoose');
const Member = require('../models/Member');
const { connectDB, EXPECTED_DB_NAME } = require('./database');

const cleanup = async () => {
    try {
        await connectDB();
        console.log(`✅ Kết nối thành công tới ${EXPECTED_DB_NAME}!`);

        console.log('🧹 Bắt đầu dọn dẹp và chuẩn hóa dữ liệu...');

        const allMembers = await Member.find().lean();
        let count = 0;

        console.log(`   - Đang xử lý sắp xếp lại ${allMembers.length} bản ghi...`);

        for (const m of allMembers) {
            const {
                _id,
                __v,
                images,
                createdAt,
                updatedAt,
                image,
                address,
                note,
                ...others
            } = m;

            const newDoc = {
                _id,
                ...others,
                address: address || '',
                note: note || '',
                image: image || ''
            };

            if (createdAt) newDoc.createdAt = createdAt;
            if (updatedAt) newDoc.updatedAt = updatedAt;

            await mongoose.connection.db.collection('members').replaceOne({ _id }, newDoc);
            count++;
        }

        console.log(`✨ Hoàn tất! Đã dọn dẹp và sắp xếp lại ${count} bản ghi.`);
    } catch (error) {
        console.error('❌ Lỗi:', error.message);
        process.exitCode = 1;
    } finally {
        if (mongoose.connection.readyState !== 0) {
            await mongoose.disconnect();
        }
    }
};

cleanup();

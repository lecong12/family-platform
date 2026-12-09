require('dotenv').config();
const express = require('express');
const path = require('path');
const mongoose = require('mongoose');
const cors = require('cors');
const { connectDB, EXPECTED_DB_NAME } = require('./utils/database');

const apiRouter = require('./routes/api');
const authRouter = require('./routes/auth');
const postsRouter = require('./routes/posts');
const archiveRouter = require('./routes/archive');
const memberAuditRouter = require('./routes/member-audit');
const dataBackupRouter = require('./routes/data-backup');
const platformRouter = require('./routes/platform');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(cors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    exposedHeaders: ['X-Image-Cleanup-Warning']
}));

app.use((req, res, next) => {
    console.log(`📡 Request: ${req.method} ${req.url}`);
    next();
});

app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    res.set('Surrogate-Control', 'no-store');
    next();
});

const publicPath = path.resolve(__dirname, 'public');
const setNoStoreHeaders = res => {
    res.set({
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0',
        'Surrogate-Control': 'no-store'
    });
};

app.use(express.static(publicPath, {
    setHeaders: (res, filePath) => {
        if (path.extname(filePath).toLowerCase() === '.html') {
            setNoStoreHeaders(res);
        }
    }
}));

app.get('/health', (req, res) => {
    const dbState = mongoose.connection.readyState;
    if (dbState === 1 && mongoose.connection.name === EXPECTED_DB_NAME) {
        return res.status(200).json({ status: 'UP', db: 'Connected' });
    }
    return res.status(503).json({ status: 'DOWN', db: 'Disconnected' });
});

app.get('/status', (req, res) => {
    const dbState = mongoose.connection.readyState;
    const states = { 0: 'Disconnected', 1: 'Connected', 2: 'Connecting', 3: 'Disconnecting' };

    res.json({
        database: states[dbState] || 'Unknown',
        database_name: dbState === 1 ? mongoose.connection.name : null,
        routers: { auth: 'OK', api: 'OK' },
        mongo_uri_configured: Boolean(process.env.MONGO_URI),
        port: PORT
    });
});

const checkDBConnected = async (req, res, next) => {
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === EXPECTED_DB_NAME) {
        return next();
    }

    try {
        console.log('⏳ Đang kết nối Database (request/cold start)...');
        await connectDB();
        return next();
    } catch (error) {
        console.error('❌ MongoDB connection failed:', error.message);
        return res.status(503).json({
            message: 'Cơ sở dữ liệu hiện không khả dụng. Vui lòng thử lại sau.',
            code: 'DATABASE_UNAVAILABLE'
        });
    }
};

app.use('/api/auth', checkDBConnected, authRouter);
app.use('/api/platform', checkDBConnected, platformRouter);
app.use('/api/posts', checkDBConnected, postsRouter);
app.use('/api/archive', checkDBConnected, archiveRouter);
app.use('/api/member-audit', checkDBConnected, memberAuditRouter);
app.use('/api/data-backup', checkDBConnected, dataBackupRouter);
app.use('/api', checkDBConnected, apiRouter);

app.use('/api/*', (req, res) => {
    res.status(404).json({
        message: 'API Route not found',
        error: 'API Route not found',
        path: req.originalUrl
    });
});

app.use((err, req, res, next) => {
    console.error('💥 Lỗi Server Toàn Cục:', err);

    if (err.name === 'MulterError') {
        if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({
                message: 'Tệp vượt quá giới hạn dung lượng cho phép.',
                error: err.message
            });
        }
        return res.status(400).json({ message: `Lỗi tải file: ${err.message}`, error: err.code });
    }

    if (!res.headersSent) {
        res.status(500).json({
            message: 'Đã có lỗi không mong muốn xảy ra ở phía server.',
            error: err.message
        });
    }
});

app.get('*', (req, res) => {
    setNoStoreHeaders(res);
    res.sendFile(path.join(publicPath, 'index.html'));
});

const gracefulShutdown = async () => {
    console.log('🛑 Đang dừng server (SIGTERM/SIGINT)...');
    try {
        if (mongoose.connection.readyState !== 0) {
            await mongoose.connection.close(false);
            console.log('✅ MongoDB connection closed.');
        }
    } finally {
        process.exit(0);
    }
};

if (require.main === module) {
    connectDB().then(() => {
        const server = app.listen(PORT, '0.0.0.0', () => {
            console.log(`🚀 Server đang chạy tại cổng ${PORT}`);
            console.log(`👉 Truy cập web tại: http://localhost:${PORT}`);
        });

        process.on('SIGTERM', gracefulShutdown);
        process.on('SIGINT', gracefulShutdown);
    }).catch(error => {
        console.error('❌ Không thể khởi động ứng dụng vì MongoDB chưa sẵn sàng:', error.message);
        process.exit(1);
    });
} else {
    // Vercel/serverless: initiate a warm connection; API middleware retries if this attempt fails.
    connectDB().catch(error => {
        console.error('⚠️ MongoDB initial connection failed; requests will retry:', error.message);
    });
}

process.on('uncaughtException', error => {
    console.error('❌ Lỗi không mong muốn (Uncaught Exception):', error);
    process.exit(1);
});

process.on('unhandledRejection', reason => {
    console.error('❌ Lỗi không được xử lý (Unhandled Rejection):', reason);
    process.exit(1);
});

module.exports = app;

const mongoose = require('mongoose');

const EXPECTED_DB_NAME = 'family_platform_db';
const DEFAULT_SERVER_SELECTION_TIMEOUT_MS = 10000;
const DEFAULT_MAX_POOL_SIZE = 10;

let connectionPromise = null;

function getPositiveIntegerEnv(name, fallback) {
    const rawValue = process.env[name];
    if (rawValue === undefined || rawValue === '') return fallback;

    const value = Number.parseInt(rawValue, 10);
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new Error(`${name} must be a positive integer.`);
    }

    return value;
}

function validateMongoUri(uri = process.env.MONGO_URI) {
    if (typeof uri !== 'string' || !uri.trim()) {
        throw new Error('MONGO_URI is not configured.');
    }

    let parsed;
    try {
        parsed = new URL(uri.trim());
    } catch {
        throw new Error('MONGO_URI is not a valid MongoDB connection string. Check URL-encoding of special characters in the password.');
    }

    if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol) || !parsed.hostname) {
        throw new Error('MONGO_URI must use mongodb:// or mongodb+srv:// and include a host.');
    }

    const databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, '').split('/')[0] || '');
    if (databaseName !== EXPECTED_DB_NAME) {
        throw new Error(`MONGO_URI must target the dedicated database "${EXPECTED_DB_NAME}".`);
    }

    return uri.trim();
}

async function connectDB() {
    if (mongoose.connection.readyState === 1) {
        if (mongoose.connection.name !== EXPECTED_DB_NAME) {
            throw new Error(`MongoDB is connected to an unexpected database. Expected "${EXPECTED_DB_NAME}".`);
        }
        return mongoose.connection;
    }

    if (connectionPromise) return connectionPromise;

    const mongoUri = validateMongoUri();
    const serverSelectionTimeoutMS = getPositiveIntegerEnv(
        'MONGO_SERVER_SELECTION_TIMEOUT_MS',
        DEFAULT_SERVER_SELECTION_TIMEOUT_MS
    );
    const maxPoolSize = getPositiveIntegerEnv('MONGO_MAX_POOL_SIZE', DEFAULT_MAX_POOL_SIZE);

    connectionPromise = mongoose.connect(mongoUri, {
        dbName: EXPECTED_DB_NAME,
        serverSelectionTimeoutMS,
        maxPoolSize,
        minPoolSize: 0
    }).then(() => {
        if (mongoose.connection.name !== EXPECTED_DB_NAME) {
            throw new Error(`MongoDB connected to an unexpected database. Expected "${EXPECTED_DB_NAME}".`);
        }
        console.log(`✅ MongoDB Connected: ${EXPECTED_DB_NAME}`);
        return mongoose.connection;
    }).catch(error => {
        connectionPromise = null;
        throw error;
    });

    return connectionPromise;
}

mongoose.connection.on('disconnected', () => {
    connectionPromise = null;
});

module.exports = {
    EXPECTED_DB_NAME,
    connectDB,
    validateMongoUri
};

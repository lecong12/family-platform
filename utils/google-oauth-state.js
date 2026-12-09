const crypto = require('crypto');

const TOKEN_TTL_SECONDS = 10 * 60;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const normalizeEmail = value => typeof value === 'string'
    ? value.trim().toLowerCase()
    : '';

const isValidEmail = value => EMAIL_PATTERN.test(normalizeEmail(value));

const base64UrlEncode = value => Buffer.from(value).toString('base64url');

const createSignedState = (payload, secret = process.env.JWT_SECRET) => {
    if (!secret || secret.length < 32) throw new Error('JWT_SECRET must be configured with at least 32 characters.');
    const body = base64UrlEncode(JSON.stringify({
        ...payload,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS
    }));
    const signature = crypto.createHmac('sha256', secret).update(body).digest('base64url');
    return body + '.' + signature;
};

const verifySignedState = (state, secret = process.env.JWT_SECRET) => {
    if (typeof state !== 'string' || !secret || secret.length < 32) return null;
    const [body, signature, extra] = state.split('.');
    if (!body || !signature || extra !== undefined) return null;
    const expected = crypto.createHmac('sha256', secret).update(body).digest();
    let received;
    try { received = Buffer.from(signature, 'base64url'); } catch { return null; }
    if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) return null;
    try {
        const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
        if (!Number.isFinite(payload.exp) || payload.exp < Math.floor(Date.now() / 1000)) return null;
        return payload;
    } catch {
        return null;
    }
};

module.exports = {
    TOKEN_TTL_SECONDS,
    normalizeEmail,
    isValidEmail,
    createSignedState,
    verifySignedState
};

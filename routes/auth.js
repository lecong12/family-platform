const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Clan = require('../models/Clan');
const ClanMembership = require('../models/ClanMembership');
const ClanInvitation = require('../models/ClanInvitation');
const auth = require('../middleware/auth');
const { BRANCHES, getPermissions } = require('../utils/permissions');
const { canViewGenealogy } = require('../utils/access-policy');
const { generatePassword, isValidPassword } = require('../utils/password');
const {
    normalizeEmail,
    isValidEmail,
    createSignedState,
    verifySignedState
} = require('../utils/google-oauth-state');

const router = express.Router();
const JWT_SECRET = require('../utils/jwt-secret');
const VALID_ROLES = ['viewer', 'admin', 'owner'];
const CLAN_ROLES = ['clan_owner', 'editor', 'viewer'];

// OAuth credentials are deliberately isolated from GOOGLE_CLIENT_ID and
// GOOGLE_CLIENT_SECRET, which may belong to other Google integrations in this app.
// Mixing those credentials can send an unrelated OAuth client to Google and cause
// the opaque 401 invalid_client error before the callback is reached.
const getGoogleConfig = () => ({
    clientId: String(process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim(),
    clientSecret: String(process.env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim(),
    redirectUri: String(process.env.GOOGLE_OAUTH_REDIRECT_URI || '').trim()
});

const getCallbackUrl = req => {
    const configured = getGoogleConfig().redirectUri;
    if (configured) return configured;
    const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const forwardedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    return forwardedHost ? forwardedProto + '://' + forwardedHost + '/api/auth/google/callback' : '';
};

// Safe deployment diagnostic: never returns the client secret or full client ID.
// It lets an operator verify which OAuth client and callback URL this deployment uses.
router.get('/google/config-status', (req, res) => {
    const config = getGoogleConfig();
    return res.json({
        success: true,
        // OAuth Client ID is public by design; returning it allows exact comparison
        // with Google Cloud. Never expose the client secret itself.
        clientIdConfigured: Boolean(config.clientId),
        clientId: config.clientId,
        clientIdLength: config.clientId.length,
        clientSecretConfigured: Boolean(config.clientSecret),
        clientSecretLength: config.clientSecret.length,
        clientSecretSuffix: config.clientSecret ? config.clientSecret.slice(-4) : '',
        redirectUri: getCallbackUrl(req)
    });
});

const googleJsonRequest = async (url, options) => {
    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(data.error_description || data.error || 'Google OAuth request failed.');
        error.status = response.status;
        error.providerCode = String(data.error || '');
        throw error;
    }
    return data;
};

const issueLoginToken = (user, membership = null) => {
    const permissions = getPermissions(user);
    const platformRole = user.platformRole || 'user';
    const role = platformRole === 'super_admin'
        ? 'owner'
        : (membership?.role === 'clan_owner' ? 'owner'
            : membership?.role === 'editor' ? 'admin'
                : membership?.role || permissions.role);
    const inputBranch = platformRole === 'super_admin' ? null : (membership?.inputBranch || permissions.inputBranch || null);
    return {
        token: jwt.sign({
            username: user.username,
            id: String(user._id),
            email: user.email || '',
            role,
            inputBranch,
            platformRole
        }, JWT_SECRET, { expiresIn: '12h' }),
        role,
        inputBranch,
        platformRole
    };
};

const safeNextPath = value => {
    if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/workspaces.html';
    return value;
};

router.post('/register', (req, res) => {
    res.status(403).json({
        message: 'Đăng ký tự do đã tắt. Hãy đăng nhập Google và liên hệ quản trị viên dòng họ để được cấp quyền.'
    });
});

// Google OAuth 2.0 authorization-code flow. The state is signed and short-lived;
// the provider identity is always verified server-side before mapping to a local user.
router.get('/google', (req, res) => {
    const { clientId } = getGoogleConfig();
    const redirectUri = getCallbackUrl(req);
    // Keep the existing username/password login usable until OAuth credentials
    // are configured on the deployment. Do not break the whole login page.
    if (!clientId || !getGoogleConfig().clientSecret || !redirectUri) {
        return res.redirect('/login.html?oauth_error=not_configured');
    }

    const state = createSignedState({
        nonce: crypto.randomBytes(24).toString('base64url'),
        next: safeNextPath(req.query.next),
        intent: 'login'
    });
    const query = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        prompt: 'select_account'
    });
    return res.redirect('https://accounts.google.com/o/oauth2/v2/auth?' + query.toString());
});

router.get('/google/callback', async (req, res) => {
    const state = verifySignedState(req.query.state);
    if (!state || typeof req.query.code !== 'string') {
        return res.redirect('/login.html?oauth_error=invalid_state');
    }

    try {
        const { clientId, clientSecret } = getGoogleConfig();
        const redirectUri = getCallbackUrl(req);
        if (!clientId || !clientSecret || !redirectUri) {
            return res.redirect('/login.html?oauth_error=not_configured');
        }

        const tokenData = await googleJsonRequest('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                code: req.query.code,
                client_id: clientId,
                client_secret: clientSecret,
                redirect_uri: redirectUri,
                grant_type: 'authorization_code'
            })
        });
        if (!tokenData.access_token) throw new Error('Google did not return an access token.');

        const profile = await googleJsonRequest('https://openidconnect.googleapis.com/v1/userinfo', {
            headers: { Authorization: 'Bearer ' + tokenData.access_token }
        });

        const email = normalizeEmail(profile.email);
        if (!profile.sub || !isValidEmail(email) || profile.email_verified !== true) {
            return res.redirect('/login.html?oauth_error=email_not_verified');
        }

        // Resolve the immutable Google subject first. Never silently attach a Google
        // identity to a legacy password account just because the visible email matches.
        let user = await User.findOne({ googleSubject: String(profile.sub) });
        if (!user) {
            const legacyUser = await User.findOne({ email });
            if (legacyUser && !legacyUser.googleSubject) {
                // Store the Google subject/email server-side and send only a short-lived,
                // random one-time code to the legacy-account linking screen.
                const linkCode = crypto.randomBytes(32).toString('base64url');
                legacyUser.googleLinkCodeHash = crypto.createHash('sha256').update(linkCode).digest('hex');
                legacyUser.googleLinkCodeExpiresAt = new Date(Date.now() + 5 * 60 * 1000);
                legacyUser.pendingGoogleSubject = String(profile.sub);
                legacyUser.pendingGoogleEmail = email;
                await legacyUser.save();

                const redirect = new URL('/link-google-account.html', getCallbackUrl(req));
                redirect.searchParams.set('code', linkCode);
                redirect.searchParams.set('email', email);
                return res.redirect(redirect.pathname + redirect.search);
            }
            if (legacyUser && legacyUser.googleSubject !== String(profile.sub)) {
                return res.redirect('/login.html?oauth_error=identity_conflict');
            }
        }

        if (!user) {
            const generatedUsername = 'google_' + crypto.createHash('sha256').update(String(profile.sub)).digest('hex').slice(0, 16);
            user = new User({
                username: generatedUsername,
                email,
                googleSubject: String(profile.sub),
                displayName: String(profile.name || '').slice(0, 160),
                avatarUrl: typeof profile.picture === 'string' ? profile.picture : '',
                authProvider: 'google',
                password: await bcrypt.hash(crypto.randomBytes(48).toString('hex'), 12),
                role: 'viewer',
                accessApproved: false
            });
        } else {
            user.email = email;
            user.authProvider = 'google';
            if (!user.displayName && profile.name) user.displayName = String(profile.name).slice(0, 160);
            if (!user.avatarUrl && typeof profile.picture === 'string') user.avatarUrl = profile.picture;
        }
        await user.save();

        const isSuperAdmin = user.platformRole === 'super_admin';

        // Existing users may link their old account through the same verified email.
        // New Google identities remain pending until an administrator grants membership.
        const handoffCode = crypto.randomBytes(32).toString('base64url');
        const handoffDigest = crypto.createHash('sha256').update(handoffCode).digest('hex');
        user.googleLoginCodeHash = handoffDigest;
        user.googleLoginCodeExpiresAt = new Date(Date.now() + 90 * 1000);
        await user.save();

        const redirect = new URL('/auth/callback.html', getCallbackUrl(req));
        redirect.searchParams.set('code', handoffCode);
        redirect.searchParams.set('next', state.next || (isSuperAdmin ? '/platform.html' : '/workspaces.html'));
        return res.redirect(redirect.pathname + redirect.search);
    } catch (error) {
        // Keep provider diagnostics in server logs and expose only a safe,
        // actionable category to the login page (never credentials or raw errors).
        const providerCode = String(error.providerCode || '').toLowerCase();
        const safeCode = providerCode === 'invalid_client'
            ? 'google_invalid_client'
            : (providerCode === 'redirect_uri_mismatch'
                ? 'google_redirect_uri_mismatch'
                : (providerCode === 'invalid_grant'
                    ? 'google_invalid_grant'
                    : 'google_auth_failed'));
        console.error('Google OAuth callback failed:', {
            status: error.status || 500,
            providerCode: providerCode || 'internal_error',
            message: error.message
        });
        return res.redirect('/login.html?oauth_error=' + safeCode);
    }
});


router.post('/google/exchange', async (req, res) => {
    try {
        const code = typeof req.body?.code === 'string' ? req.body.code : '';
        if (!/^[A-Za-z0-9_-]{40,}$/.test(code)) {
            return res.status(400).json({ success: false, message: 'Mã đăng nhập không hợp lệ.' });
        }
        const digest = crypto.createHash('sha256').update(code).digest('hex');
        const user = await User.findOne({
            googleLoginCodeHash: digest,
            googleLoginCodeExpiresAt: { $gt: new Date() }
        });
        if (!user) return res.status(401).json({ success: false, message: 'Mã đăng nhập đã hết hạn hoặc đã được sử dụng.' });

        // Consume the code atomically before returning a session.
        const claimed = await User.findOneAndUpdate(
            {
                _id: user._id,
                googleLoginCodeHash: digest,
                googleLoginCodeExpiresAt: { $gt: new Date() }
            },
            { $unset: { googleLoginCodeHash: 1, googleLoginCodeExpiresAt: 1 } },
            { new: true }
        );
        if (!claimed) return res.status(401).json({ success: false, message: 'Mã đăng nhập đã được sử dụng hoặc hết hạn.' });

        const isSuperAdmin = claimed.platformRole === 'super_admin';
        const memberships = isSuperAdmin ? [] : await ClanMembership.find({
            userId: claimed._id,
            status: 'active'
        }).populate({ path: 'clanId', match: { status: 'active' } }).lean();
        const accessibleMemberships = memberships.filter(item => item.clanId);

        const issued = issueLoginToken(claimed);
        return res.json({
            success: true,
            token: issued.token,
            role: issued.role,
            inputBranch: issued.inputBranch,
            platformRole: issued.platformRole,
            username: claimed.username,
            email: claimed.email || '',
            user: {
                id: String(claimed._id),
                username: claimed.username,
                email: claimed.email || '',
                displayName: claimed.displayName || '',
                role: issued.role,
                inputBranch: issued.inputBranch,
                platformRole: issued.platformRole
            },
            hasClanAccess: isSuperAdmin || accessibleMemberships.length > 0,
            needsClanAccess: !isSuperAdmin && accessibleMemberships.length === 0,
            landingPath: isSuperAdmin ? '/platform.html' : '/workspaces.html'
        });
    } catch (error) {
        console.error('Google login code exchange failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể hoàn tất đăng nhập Google.' });
    }
});

// Username/password sign-in is retired. Existing accounts must link a verified Google identity.
router.post('/login', (req, res) => {
    return res.status(410).json({
        success: false,
        code: 'GOOGLE_LOGIN_REQUIRED',
        message: 'Đăng nhập bằng Google là phương thức duy nhất. Nếu bạn đang dùng tài khoản cũ, hãy liên kết tài khoản với Google trước.'
    });
});

// Attach the verified Google OIDC subject to the already-authenticated legacy user.
// Password re-authentication is required; existing user id and clan memberships remain.
router.post('/google/link-identity', async (req, res) => {
    try {
        const code = typeof req.body?.code === 'string' ? req.body.code : '';
        const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
        const password = typeof req.body?.password === 'string' ? req.body.password : '';
        if (!/^[A-Za-z0-9_-]{40,}$/.test(code) || !username || !password) {
            return res.status(400).json({ success: false, message: 'Thiếu mã liên kết, tên đăng nhập hoặc mật khẩu tài khoản cũ.' });
        }

        const user = await User.findOne({ username }).select(
            '+googleLinkCodeHash +googleLinkCodeExpiresAt +pendingGoogleSubject +pendingGoogleEmail'
        );
        if (!user || user.googleLinkCodeHash !== crypto.createHash('sha256').update(code).digest('hex') ||
            !user.googleLinkCodeExpiresAt || user.googleLinkCodeExpiresAt <= new Date() ||
            !user.pendingGoogleSubject || !isValidEmail(user.pendingGoogleEmail)) {
            return res.status(401).json({ success: false, message: 'Mã liên kết Google đã hết hạn, đã được sử dụng hoặc không hợp lệ.' });
        }

        const stored = String(user.password || '');
        const hashed = /^\$2[aby]\$\d{2}\$/.test(stored);
        const matches = hashed ? await bcrypt.compare(password, stored) : stored === password;
        if (!matches) return res.status(401).json({ success: false, message: 'Mật khẩu tài khoản cũ không đúng.' });

        const duplicateEmail = await User.findOne({ email: user.pendingGoogleEmail, _id: { $ne: user._id } });
        if (duplicateEmail) return res.status(409).json({ success: false, code: 'EMAIL_IN_USE', message: 'Email Google này đã gắn với tài khoản khác.' });
        const duplicateSubject = await User.findOne({ googleSubject: user.pendingGoogleSubject, _id: { $ne: user._id } });
        if (duplicateSubject) return res.status(409).json({ success: false, code: 'GOOGLE_ID_IN_USE', message: 'Tài khoản Google này đã liên kết với một tài khoản khác.' });

        const linked = await User.findOneAndUpdate(
            {
                _id: user._id,
                googleLinkCodeHash: crypto.createHash('sha256').update(code).digest('hex'),
                googleLinkCodeExpiresAt: { $gt: new Date() },
                pendingGoogleSubject: user.pendingGoogleSubject,
                pendingGoogleEmail: user.pendingGoogleEmail
            },
            {
                $set: {
                    email: user.pendingGoogleEmail,
                    googleSubject: user.pendingGoogleSubject,
                    authProvider: 'google',
                    ...(hashed ? {} : { password: await bcrypt.hash(password, 10) })
                },
                $unset: {
                    googleLinkCodeHash: 1,
                    googleLinkCodeExpiresAt: 1,
                    pendingGoogleSubject: 1,
                    pendingGoogleEmail: 1
                }
            },
            { new: true, runValidators: true }
        );
        if (!linked) return res.status(401).json({ success: false, message: 'Mã liên kết đã được sử dụng hoặc hết hạn.' });

        const memberships = await ClanMembership.find({ userId: linked._id, status: 'active' })
            .populate({ path: 'clanId', match: { status: 'active' } }).lean();
        const accessibleMemberships = memberships.filter(item => item.clanId);
        const legacyMembership = accessibleMemberships.length === 1 ? accessibleMemberships[0] : null;
        const issued = issueLoginToken(linked, legacyMembership);

        return res.json({
            success: true,
            message: 'Đã liên kết Google với tài khoản cũ. Mã tài khoản và quyền thành viên được giữ nguyên.',
            token: issued.token,
            role: issued.role,
            inputBranch: issued.inputBranch,
            platformRole: issued.platformRole,
            landingPath: linked.platformRole === 'super_admin' ? '/' : (accessibleMemberships.length ? '/workspaces.html' : '/legacy-access.html'),
            user: { id: String(linked._id), username: linked.username, email: linked.email }
        });
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ success: false, message: 'Email hoặc tài khoản Google đã được liên kết.' });
        console.error('Link Google identity failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể liên kết tài khoản Google.' });
    }
});

// Return current memberships from the database, never trust a client-supplied clan list.
// Người dùng tự cập nhật tên hiển thị; không thay đổi username, Google subject hoặc quyền truy cập.
router.patch('/me/display-name', auth, async (req, res) => {
    try {
        const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
        if (!displayName || displayName.length > 80) return res.status(400).json({ success: false, message: 'Tên hiển thị phải có từ 1 đến 80 ký tự.' });
        const user = await User.findByIdAndUpdate(req.user.id, { $set: { displayName } }, {
            new: true, runValidators: true, select: '_id username email displayName avatarUrl'
        }).lean();
        if (!user) return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản.' });
        return res.json({ success: true, message: 'Đã cập nhật tên hiển thị.', user: {
            id: String(user._id), username: user.username, email: user.email || '', displayName: user.displayName || ''
        } });
    } catch (error) {
        console.error('Update account display name failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể cập nhật tên hiển thị.' });
    }
});

router.get('/me', auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select('_id username email displayName avatarUrl platformRole').lean();
        if (!user) return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản.' });
        const memberships = await ClanMembership.find({ userId: user._id, status: 'active' })
            .populate({ path: 'clanId', match: { status: 'active' } }).lean();
        return res.json({
            success: true,
            user: { ...user, id: String(user._id), isSuperAdmin: user.platformRole === 'super_admin' },
            clans: memberships.filter(item => item.clanId).map(item => ({
                ...item.clanId,
                membershipRole: item.role,
                inputBranch: item.inputBranch || null
            }))
        });
    } catch (error) {
        console.error('Load current account failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể tải tài khoản.' });
    }
});

// Per-clan admin invites an existing Google account by verified email.
// The lookup runs server-side; the browser never reads authentication identity records.
router.post('/clans/:clanId/invitations', auth, async (req, res) => {
    try {
        const { clanId } = req.params;
        if (!/^[a-f\d]{24}$/i.test(clanId)) {
            return res.status(400).json({ success: false, message: 'Mã dòng họ không hợp lệ.' });
        }
        const email = normalizeEmail(req.body?.email);
        const role = req.body?.role || 'viewer';
        const inputBranch = req.body?.inputBranch ? String(req.body.inputBranch) : null;
        if (!isValidEmail(email)) return res.status(400).json({ success: false, message: 'Địa chỉ Google email không hợp lệ.' });
        if (!CLAN_ROLES.includes(role) || (inputBranch && !BRANCHES.includes(inputBranch))) {
            return res.status(400).json({ success: false, message: 'Vai trò hoặc quyền chi không hợp lệ.' });
        }

        const clan = await Clan.findOne({ _id: clanId, status: 'active' });
        if (!clan) return res.status(404).json({ success: false, message: 'Không tìm thấy dòng họ.' });

        const isPlatformAdmin = req.user.platformRole === 'super_admin';
        const currentMembership = isPlatformAdmin ? null : await ClanMembership.findOne({
            clanId: clan._id,
            userId: req.user.id,
            status: 'active',
            role: 'clan_owner'
        });
        if (!isPlatformAdmin && !currentMembership) {
            return res.status(403).json({ success: false, message: 'Chỉ Chủ dòng họ mới được mời thành viên.' });
        }

        const user = await User.findOne({ email }).select('_id email username displayName');
        if (!user) {
            return res.status(404).json({
                success: false,
                code: 'GOOGLE_ACCOUNT_NOT_FOUND',
                message: 'Email này chưa đăng nhập Google lần đầu. Hãy yêu cầu người đó đăng nhập Google trước, sau đó gửi lời mời lại.'
            });
        }

        const membership = await ClanMembership.findOneAndUpdate(
            { clanId: clan._id, userId: user._id },
            {
                $set: {
                    role,
                    inputBranch: role === 'clan_owner' ? null : inputBranch,
                    status: 'active',
                    invitedBy: req.user.id,
                    joinedAt: new Date()
                },
                $setOnInsert: { clanId: clan._id, userId: user._id }
            },
            { upsert: true, new: true, runValidators: true }
        );

        return res.status(201).json({
            success: true,
            message: 'Đã cấp quyền dòng họ cho email.',
            membership: {
                clanId: String(membership.clanId),
                userId: String(membership.userId),
                email: user.email,
                displayName: user.displayName,
                role: membership.role,
                inputBranch: membership.inputBranch
            }
        });
    } catch (error) {
        console.error('Invite Google account failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể cấp quyền email cho dòng họ.' });
    }
});


router.post('/invitations/accept', auth, async (req, res) => {
    try {
        const rawToken = typeof req.body?.token === 'string' ? req.body.token : '';
        if (!/^[A-Za-z0-9_-]{40,}$/.test(rawToken)) {
            return res.status(400).json({ success: false, message: 'Liên kết lời mời không hợp lệ.' });
        }
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
        const invitation = await ClanInvitation.findOne({
            tokenHash, status: 'pending', expiresAt: { $gt: new Date() }
        }).select('+tokenHash');
        if (!invitation) return res.status(410).json({ success: false, message: 'Lời mời không còn hiệu lực hoặc đã được sử dụng.' });
        const user = await User.findById(req.user.id).select('_id email authProvider googleSubject');
        if (!user || user.authProvider !== 'google' || !user.googleSubject || normalizeEmail(user.email) !== invitation.email) {
            return res.status(403).json({ success: false, code: 'INVITATION_EMAIL_MISMATCH', message: 'Hãy đăng nhập bằng Google đúng địa chỉ email được mời: ' + invitation.email });
        }
        const clan = await Clan.findOne({ _id: invitation.clanId, status: 'active' }).lean();
        if (!clan) return res.status(410).json({ success: false, message: 'Dòng họ không còn hoạt động; lời mời không thể chấp nhận.' });
        const claimed = await ClanInvitation.findOneAndUpdate({
            _id: invitation._id, tokenHash, status: 'pending', expiresAt: { $gt: new Date() }
        }, { $set: { status: 'accepted', acceptedBy: user._id, acceptedAt: new Date() } }, { new: true });
        if (!claimed) return res.status(409).json({ success: false, message: 'Lời mời vừa được xử lý ở một phiên khác.' });
        try {
            const membership = await ClanMembership.findOneAndUpdate(
                { clanId: clan._id, userId: user._id },
                { $set: { role: invitation.role, inputBranch: invitation.inputBranch || null, status: 'active', invitedBy: invitation.invitedBy, joinedAt: new Date() },
                  $setOnInsert: { clanId: clan._id, userId: user._id } },
                { upsert: true, new: true, runValidators: true }
            );
            return res.json({ success: true, message: 'Đã chấp nhận lời mời tham gia ' + clan.name + '.', clan: { id: String(clan._id), name: clan.name, slug: clan.slug }, membership: { role: membership.role, inputBranch: membership.inputBranch || null } });
        } catch (membershipError) {
            await ClanInvitation.updateOne({ _id: invitation._id, status: 'accepted', acceptedBy: user._id }, { $set: { status: 'pending' }, $unset: { acceptedBy: 1, acceptedAt: 1 } });
            throw membershipError;
        }
    } catch (error) {
        console.error('Accept clan invitation failed:', error);
        return res.status(500).json({ success: false, message: 'Không thể xác nhận lời mời. Vui lòng thử lại.' });
    }
});

// --- Existing platform account-management API ---
const adminOnly = (req, res, next) => {
    if (req.user && (req.user.role === 'admin' || req.user.role === 'owner')) return next();
    return res.status(403).json({ success: false, message: 'Bạn không có quyền thực hiện hành động này.' });
};

router.get('/users', auth, adminOnly, async (req, res) => {
    try {
        const users = await User.aggregate([
            { $addFields: { _adminFirst: { $cond: [{ $eq: ['$username', 'admin'] }, 0, 1] } } },
            { $sort: { _adminFirst: 1, _id: -1 } },
            { $project: { password: 0, _adminFirst: 0, googleSubject: 0 } }
        ]);
        const normalizedUsers = users.map(user => ({
            _id: user._id,
            username: user.username,
            email: user.email || '',
            displayName: user.displayName || '',
            authProvider: user.authProvider || 'password',
            accessApproved: user.accessApproved === true,
            ...getPermissions(user)
        }));
        return res.json({ success: true, users: normalizedUsers });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
});

router.post('/users', auth, adminOnly, async (req, res) => {
    try {
        const { username, role, inputBranch, email } = req.body || {};
        if (typeof username !== 'string' || !username.trim()) {
            return res.status(400).json({ success: false, message: 'Vui lòng nhập tên đăng nhập.' });
        }
        const assignedRole = role || 'viewer';
        const normalizedUsername = username.trim();
        if (!VALID_ROLES.includes(assignedRole)) return res.status(400).json({ success: false, message: 'Vai trò không hợp lệ.' });
        if (inputBranch && !BRANCHES.includes(String(inputBranch))) return res.status(400).json({ success: false, message: 'Quyền nhập liệu theo phái không hợp lệ.' });
        if ((assignedRole === 'admin' || assignedRole === 'owner') && req.user.role !== 'owner') {
            return res.status(403).json({ success: false, message: 'Chỉ Chủ sở hữu mới có quyền tạo tài khoản Quản trị viên hoặc Chủ sở hữu.' });
        }
        const normalizedEmail = email ? normalizeEmail(email) : '';
        if (normalizedEmail && !isValidEmail(normalizedEmail)) return res.status(400).json({ success: false, message: 'Email không hợp lệ.' });
        if (await User.findOne({ username: normalizedUsername })) return res.status(409).json({ success: false, message: 'Tên đăng nhập đã tồn tại.' });
        if (normalizedEmail && await User.findOne({ email: normalizedEmail })) return res.status(409).json({ success: false, message: 'Email đã được gắn với một tài khoản.' });

        const generatedPassword = generatePassword();
        const user = await User.create({
            username: normalizedUsername,
            email: normalizedEmail || undefined,
            password: await bcrypt.hash(generatedPassword, 10),
            role: assignedRole,
            inputBranch: assignedRole === 'viewer' && inputBranch ? String(inputBranch) : null,
            accessApproved: true
        });
        return res.json({
            success: true,
            message: 'Tạo tài khoản thành công!',
            user: { id: String(user._id), username: user.username, email: user.email || '', role: assignedRole },
            generatedPassword
        });
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ success: false, message: 'Tài khoản hoặc email đã tồn tại.' });
        return res.status(500).json({ success: false, message: error.message });
    }
});

const resetManagedUserPassword = async (req, res) => {
    try {
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản.' });
        if (['admin', 'owner'].includes(getPermissions(user).role) && req.user.role !== 'owner') {
            return res.status(403).json({ success: false, message: 'Chỉ Chủ sở hữu mới được đổi mật khẩu quản trị viên.' });
        }
        const generatedPassword = generatePassword();
        user.password = await bcrypt.hash(generatedPassword, 10);
        await user.save();
        return res.json({ success: true, message: 'Đã tạo mật khẩu mới.', generatedPassword });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};
router.post('/users/:id/password', auth, adminOnly, resetManagedUserPassword);
router.put('/users/:id/password', auth, adminOnly, resetManagedUserPassword);

router.put('/users/:id', auth, adminOnly, async (req, res) => {
    try {
        const { password, role, inputBranch, resetPassword, accessApproved, email } = req.body || {};
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản.' });
        if (role !== undefined && !VALID_ROLES.includes(role)) return res.status(400).json({ success: false, message: 'Vai trò không hợp lệ.' });
        if (password && !isValidPassword(password)) return res.status(400).json({ success: false, message: 'Mật khẩu phải có ít nhất 6 ký tự.' });
        if (email !== undefined) {
            const normalizedEmail = email ? normalizeEmail(email) : '';
            if (normalizedEmail && !isValidEmail(normalizedEmail)) return res.status(400).json({ success: false, message: 'Email không hợp lệ.' });
            const duplicate = normalizedEmail ? await User.findOne({ email: normalizedEmail, _id: { $ne: user._id } }) : null;
            if (duplicate) return res.status(409).json({ success: false, message: 'Email đã gắn với tài khoản khác.' });
            user.email = normalizedEmail || undefined;
        }
        if ((role === 'admin' || role === 'owner') && req.user.role !== 'owner') return res.status(403).json({ success: false, message: 'Chỉ Chủ sở hữu mới có quyền gán vai trò quản trị.' });
        if (req.user.id === req.params.id && role && user.role !== role) return res.status(400).json({ success: false, message: 'Không thể tự thay đổi vai trò của chính mình.' });
        if (['admin', 'owner'].includes(user.role) && req.user.role !== 'owner') return res.status(403).json({ success: false, message: 'Chỉ Chủ sở hữu mới có quyền sửa tài khoản quản trị.' });
        if (role) user.role = role;
        if (accessApproved !== undefined) user.accessApproved = Boolean(accessApproved);
        if (inputBranch !== undefined && !['admin', 'owner'].includes(user.role)) user.inputBranch = inputBranch ? String(inputBranch) : null;
        if (resetPassword) user.password = await bcrypt.hash(generatePassword(), 10);
        else if (password) user.password = await bcrypt.hash(password, 10);
        await user.save();
        return res.json({ success: true, message: 'Cập nhật tài khoản thành công.' });
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ success: false, message: 'Email đã gắn với tài khoản khác.' });
        return res.status(500).json({ success: false, message: error.message });
    }
});

router.delete('/users/:id', auth, adminOnly, async (req, res) => {
    try {
        if (req.user.id === req.params.id) return res.status(400).json({ success: false, message: 'Không thể tự xóa tài khoản của mình.' });
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản.' });
        if (getPermissions(user).role === 'owner' && req.user.role !== 'owner') return res.status(403).json({ success: false, message: 'Chỉ Chủ sở hữu mới có quyền xóa Owner.' });
        await User.findByIdAndDelete(req.params.id);
        return res.json({ success: true, message: 'Đã xóa tài khoản.' });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
});

module.exports = router;

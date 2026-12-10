const MemberAudit = require('../models/MemberAudit');

function getActorDisplayName(actor = {}) {
    const displayName = String(actor.displayName || '').trim();
    const email = String(actor.email || '').trim();
    const username = String(actor.username || '').trim();
    const isOpaqueGoogleId = /^google_[a-f0-9]{8,}$/i.test(username);
    if (displayName && email) return displayName + ' (' + email + ')';
    if (displayName) return displayName;
    if (email) return email;
    if (username && !isOpaqueGoogleId) return username;
    return 'Tài khoản Google (chưa cập nhật tên)';
}

const toPlainSnapshot = member => {
    if (!member) return null;
    const plain = typeof member.toObject === 'function'
        ? member.toObject({ depopulate: true, minimize: false })
        : { ...member };
    delete plain.__v;
    return plain;
};

async function recordMemberAudit(req, input) {
    const snapshots = (input.snapshots || [])
        .filter(item => item && item.member_id)
        .map(item => ({
            member_id: String(item.member_id),
            before: toPlainSnapshot(item.before),
            after: toPlainSnapshot(item.after)
        }));

    if (!snapshots.length) return null;

    const actor = req.user || {};
    return MemberAudit.create({
        action_type: input.action_type,
        target_member_id: String(input.target_member_id),
        target_member_name: String(input.target_member_name || ''),
        summary: String(input.summary || ''),
        actor_id: String(actor.id || ''),
        actor_name: getActorDisplayName(actor),
        actor_role: String(actor.role || 'viewer'),
        snapshots
    });
}

module.exports = { recordMemberAudit, toPlainSnapshot, getActorDisplayName };

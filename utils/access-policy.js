const { getPermissions } = require('./permissions');

const canViewGenealogy = user => {
    if (user?.platformRole === 'super_admin') return true;
    const role = getPermissions(user).role;
    return role === 'admin' || role === 'owner' || user?.accessApproved === true;
};

module.exports = { canViewGenealogy };

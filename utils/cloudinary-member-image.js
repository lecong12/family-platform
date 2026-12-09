const crypto = require('crypto');

function slugifyImageNamePart(value, fallback, maxLength) {
    const slug = String(value ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, character => character === 'đ' ? 'd' : 'D')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, maxLength);
    return slug || fallback;
}

function createMemberImagePublicId({ fullName, generation, branch } = {}) {
    const name = slugifyImageNamePart(fullName, 'member', 24);
    const generationId = slugifyImageNamePart(generation, '0', 6);
    const branchId = slugifyImageNamePart(branch, '0', 8);
    const uniqueId = crypto.randomBytes(6).toString('hex');
    return `${name}_g${generationId}_p${branchId}_${uniqueId}`;
}

function extractMemberImagePublicId(imageUrl, cloudName) {
    if (!imageUrl || !cloudName) return null;

    let url;
    try {
        url = new URL(imageUrl);
    } catch (error) {
        return null;
    }

    if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com' || url.port) {
        return null;
    }

    const segments = url.pathname.split('/').filter(Boolean);
    if (segments[0] !== cloudName) return null;

    const uploadIndex = segments.findIndex((segment, index) =>
        segment === 'upload' && segments[index - 1] === 'image'
    );
    if (uploadIndex === -1) return null;

    const legacyFolderIndex = segments.findIndex((segment, index) =>
        index > uploadIndex && segment === 'family-app' && segments[index + 1] === 'members'
    );
    const tenantFolderIndex = segments.findIndex((segment, index) =>
        index > uploadIndex && segment === 'family-platform' && segments[index + 2] === 'members'
    );
    const folderIndex = legacyFolderIndex !== -1 ? legacyFolderIndex : tenantFolderIndex;
    if (folderIndex === -1 || folderIndex + (folderIndex === tenantFolderIndex ? 3 : 2) >= segments.length) return null;

    const publicIdSegments = segments.slice(folderIndex);
    const lastSegment = publicIdSegments[publicIdSegments.length - 1];
    publicIdSegments[publicIdSegments.length - 1] = lastSegment.replace(/\.[^.]+$/, '');
    const publicId = publicIdSegments.join('/');

    return publicId === 'family-app/members' ? null : publicId;
}

module.exports = { createMemberImagePublicId, extractMemberImagePublicId };

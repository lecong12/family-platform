const { lunarToSolar } = require('../public/js/vietnamese-lunar-calendar');

function normalizeId(value) {
    const id = String(value ?? '').trim();
    return id && id !== '0' && !['null', 'undefined'].includes(id.toLowerCase()) ? id : '';
}

function getAncestorLineages(member, members) {
    const membersById = new Map(
        members.filter(candidate => candidate && normalizeId(candidate.id))
            .map(candidate => [normalizeId(candidate.id), candidate])
    );
    const startId = normalizeId(member?.id);
    if (!startId || !membersById.has(startId)) return new Map();

    const lineages = new Map([[startId, [membersById.get(startId)]]]);
    const queue = [startId];
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
        const currentId = queue[cursor];
        const current = membersById.get(currentId);
        const currentPath = lineages.get(currentId);
        for (const parentId of [normalizeId(current?.fid), normalizeId(current?.mid)]) {
            if (!parentId || lineages.has(parentId)) continue;
            const parent = membersById.get(parentId);
            if (!parent) continue;
            lineages.set(parentId, [...currentPath, parent]);
            queue.push(parentId);
        }
    }
    return lineages;
}

function parseBirthParts(member) {
    const lunarYear = Number(member?.birth_lunar_year);
    const lunarMonth = Number(member?.birth_lunar_month);
    const lunarDay = Number(member?.birth_lunar_day);
    if (member?.birth_calendar === 'lunar' && lunarYear > 0 && lunarMonth > 0 && lunarDay > 0) {
        const solar = lunarToSolar(lunarDay, lunarMonth, lunarYear, member?.birth_lunar_is_leap === true);
        if (solar) return { year: solar.year, month: solar.month, day: solar.day };
    }

    const value = String(member?.birth_date ?? '').trim();
    let match = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(value);
    let parts = null;
    if (match) {
        parts = { year: Number(match[1]), month: match[2] ? Number(match[2]) : null, day: match[3] ? Number(match[3]) : null };
    } else {
        match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(value);
        if (match) parts = { year: Number(match[3]), month: Number(match[2]), day: Number(match[1]) };
    }
    if (!parts || !parts.year) return null;

    if (member?.birth_calendar === 'lunar' && parts.month && parts.day) {
        const solar = lunarToSolar(parts.day, parts.month, parts.year, member?.birth_lunar_is_leap === true);
        if (solar) return { year: solar.year, month: solar.month, day: solar.day };
    }
    return parts;
}

/** -1 means a is older, 1 means b is older, null means unknown. */
function compareBirthDate(a, b) {
    const first = parseBirthParts(a);
    const second = parseBirthParts(b);
    if (!first || !second) return null;
    if (first.year !== second.year) return first.year < second.year ? -1 : 1;
    if (first.month == null || second.month == null) return null;
    if (first.month !== second.month) return first.month < second.month ? -1 : 1;
    if (first.day == null || second.day == null) return null;
    if (first.day !== second.day) return first.day < second.day ? -1 : 1;
    return null;
}

function compareOrder(a, b) {
    const first = Number(a?.order);
    const second = Number(b?.order);
    if (!Number.isFinite(first) || !Number.isFinite(second) || first === second) return null;
    return first < second ? -1 : 1;
}

/** Full siblings: order first; half siblings: birth date first. */
function compareSeniority(a, b, sameParents) {
    const first = sameParents ? compareOrder(a, b) : compareBirthDate(a, b);
    if (first !== null) return first;
    return sameParents ? compareBirthDate(a, b) : compareOrder(a, b);
}

function areFullSiblings(a, b) {
    if (!a || !b) return false;
    const af = normalizeId(a.fid), bf = normalizeId(b.fid);
    const am = normalizeId(a.mid), bm = normalizeId(b.mid);
    return Boolean(af && bf && am && bm && af === bf && am === bm);
}

function sideFromChildToParent(child, parent) {
    if (!child || !parent) return 'unknown';
    if (normalizeId(child.fid) === normalizeId(parent.id)) return 'paternal';
    if (normalizeId(child.mid) === normalizeId(parent.id)) return 'maternal';
    return 'unknown';
}

function pathSide(path) {
    if (!Array.isArray(path) || path.length < 2) return 'unknown';
    // Classify the branch from the descendant's recorded parent link.
    // Looking only at the common ancestor's child mislabels a maternal branch
    // whenever the mother herself has a recorded father.
    return sideFromChildToParent(path[path.length - 1], path[path.length - 2]);
}

function getAncestorTitle(distance, ancestor, side) {
    if (distance === 1) return side === 'paternal' ? 'Cha' : side === 'maternal' ? 'Mẹ' : 'Cha/mẹ';
    if (distance === 2) {
        return ancestor?.gender === 'Nữ' ? 'Bà' : 'Ông';
    }
    if (distance === 3) return 'Cố';
    if (distance === 4) return 'Vãi';
    if (distance === 5) return 'Cao';
    if (distance > 5) return 'Ngài';
    return '';
}

function descendantTerm(distance) {
    return 'Hậu duệ đời thứ ' + distance;
}

function siblingTerm(caller, other, sameParents, suffix) {
    const order = compareSeniority(other, caller, sameParents);
    let term;
    if (order === -1) term = other.gender === 'Nữ' ? 'Chị gái' : other.gender === 'Nam' ? 'Anh trai' : 'Anh/chị';
    else if (order === 1) term = other.gender === 'Nữ' ? 'Em gái' : other.gender === 'Nam' ? 'Em trai' : 'Em';
    else term = other.gender === 'Nữ' ? 'Chị/em gái' : other.gender === 'Nam' ? 'Anh/em trai' : 'Anh/chị/em';
    return term + (suffix || '');
}

function cousinTerm(caller, other) {
    const order = compareSeniority(other, caller, false);
    if (order === -1) return other.gender === 'Nữ' ? 'Chị họ' : 'Anh họ';
    if (order === 1) return 'Em họ';
    return 'Anh/chị/em họ';
}

function getAuntOrUncleLabel(parent, candidate, sameParents, side) {
    if (side === 'maternal') return candidate.gender === 'Nữ' ? 'Dì' : 'Cậu';
    const order = compareSeniority(candidate, parent, sameParents);
    if (candidate.gender === 'Nữ') {
        if (order === -1) return 'Bác gái';
        if (order === 1) return 'O';
        return 'Bác gái/O';
    }
    if (order === -1) return 'Bác';
    if (order === 1) return 'Chú';
    return 'Bác/Chú';
}

function findRelationship(firstId, secondId, members) {
    if (!Array.isArray(members)) throw new TypeError('Danh sách thành viên phải là một mảng.');

    const membersById = new Map(
        members.filter(member => member && normalizeId(member.id))
            .map(member => [normalizeId(member.id), member])
    );
    const first = membersById.get(normalizeId(firstId));
    const second = membersById.get(normalizeId(secondId));
    if (!first || !second) return { status: 'member-not-found', relationships: [] };
    if (normalizeId(first.id) === normalizeId(second.id)) {
        return { status: 'same-member', first, second, relationships: [] };
    }

    const firstLineages = getAncestorLineages(first, members);
    const secondLineages = getAncestorLineages(second, members);
    const candidates = [];

    for (const [ancestorId, firstLineage] of firstLineages) {
        const secondLineage = secondLineages.get(ancestorId);
        if (!secondLineage || (firstLineage.length < 2 && secondLineage.length < 2)) continue;

        const firstPath = firstLineage.slice().reverse();
        const secondPath = secondLineage.slice().reverse();
        const firstGenerations = firstLineage.length - 1;
        const secondGenerations = secondLineage.length - 1;
        const commonAncestor = membersById.get(ancestorId);
        const sideA = pathSide(firstPath);
        const sideB = pathSide(secondPath);
        const sameParentBranch = areFullSiblings(firstPath[1], secondPath[1]);

        const relationship = {
            commonAncestor, firstPath, secondPath, firstGenerations, secondGenerations,
            totalGenerations: firstGenerations + secondGenerations, sideA, sideB,
            kinship: null, commonAncestorTitle: null, relationshipType: 'unclassified'
        };

        if (firstGenerations === 0) {
            relationship.kinship = getAncestorTitle(secondGenerations, commonAncestor, sideB);
            relationship.commonAncestorTitle = relationship.kinship;
            relationship.relationshipType = 'direct-ancestor';
            relationship.firstToSecond = descendantTerm(secondGenerations, second.gender);
            relationship.secondToFirst = relationship.kinship;
        } else if (secondGenerations === 0) {
            relationship.kinship = getAncestorTitle(firstGenerations, commonAncestor, sideA);
            relationship.commonAncestorTitle = relationship.kinship;
            relationship.relationshipType = 'direct-ancestor';
            relationship.firstToSecond = relationship.kinship;
            relationship.secondToFirst = descendantTerm(firstGenerations, first.gender);
        } else if (firstGenerations === 1 && secondGenerations === 1) {
            const sameFather = normalizeId(first.fid) && normalizeId(first.fid) === normalizeId(second.fid);
            const sameMother = normalizeId(first.mid) && normalizeId(first.mid) === normalizeId(second.mid);
            const sameParents = Boolean(sameFather && sameMother);
            const suffix = sameParents ? ' ruột' : sameFather ? ' cùng cha' : sameMother ? ' cùng mẹ' : '';
            relationship.relationshipType = 'siblings';
            relationship.kinship = sameParents ? 'Anh chị em ruột' : sameFather ? 'Anh chị em cùng cha' : sameMother ? 'Anh chị em cùng mẹ' : 'Anh chị em';
            relationship.firstToSecond = siblingTerm(first, second, sameParents, suffix);
            relationship.secondToFirst = siblingTerm(second, first, sameParents, suffix);
            relationship.commonAncestorTitle = getAncestorTitle(1, commonAncestor, sideA);
        } else if (firstGenerations === 2 && secondGenerations === 1) {
            const parent = firstPath[1], candidate = secondPath[1];
            const label = getAuntOrUncleLabel(parent, candidate, areFullSiblings(parent, candidate), sideA);
            relationship.relationshipType = 'aunt-uncle';
            relationship.kinship = label;
            relationship.firstToSecond = 'Cháu';
            relationship.secondToFirst = label;
            relationship.commonAncestorTitle = getAncestorTitle(2, commonAncestor, sideA);
        } else if (firstGenerations === 1 && secondGenerations === 2) {
            const parent = secondPath[1], candidate = firstPath[1];
            const label = getAuntOrUncleLabel(parent, candidate, areFullSiblings(parent, candidate), sideB);
            relationship.relationshipType = 'aunt-uncle';
            relationship.kinship = label;
            relationship.firstToSecond = label;
            relationship.secondToFirst = 'Cháu';
            relationship.commonAncestorTitle = getAncestorTitle(2, commonAncestor, sideB);
        } else if (firstGenerations === 2 && secondGenerations === 2) {
            const branchA = firstPath[1], branchB = secondPath[1];
            if (branchA?.gender === 'Nam' && branchB?.gender === 'Nam' && sameParentBranch) {
                relationship.kinship = 'Anh em con chú con bác';
                relationship.relationshipType = 'paternal-cousins';
                relationship.firstToSecond = relationship.kinship;
                relationship.secondToFirst = relationship.kinship;
            } else {
                relationship.kinship = 'Anh/chị/em họ';
                relationship.relationshipType = 'cousins';
                relationship.firstToSecond = cousinTerm(first, second);
                relationship.secondToFirst = cousinTerm(second, first);
            }
            relationship.commonAncestorTitle = getAncestorTitle(2, commonAncestor, sideA);
        } else if (firstGenerations === 3 && secondGenerations === 3) {
            const branchA = firstPath[1], branchB = secondPath[1];
            if (branchA?.gender === 'Nam' && branchB?.gender === 'Nam' && sameParentBranch) {
                relationship.kinship = 'Anh em thúc bá lại';
                relationship.relationshipType = 'paternal-cousins';
                relationship.firstToSecond = relationship.kinship;
                relationship.secondToFirst = relationship.kinship;
            }
        }

        relationship.firstToSecond = relationship.firstToSecond || relationship.kinship || 'Chưa đủ dữ liệu để kết luận danh xưng';
        relationship.secondToFirst = relationship.secondToFirst || relationship.kinship || 'Chưa đủ dữ liệu để kết luận danh xưng';
        candidates.push(relationship);
    }

    candidates.sort((a, b) => {
        // Khi khoảng cách bằng nhau và cả hai phía đều có đủ cha/mẹ,
        // ưu tiên tổ tiên chung theo đường cha ở cả hai nhánh.
        const aFirst = a.firstPath[a.firstPath.length - 1];
        const aSecond = a.secondPath[a.secondPath.length - 1];
        const bFirst = b.firstPath[b.firstPath.length - 1];
        const bSecond = b.secondPath[b.secondPath.length - 1];
        const aHasBothParents = Boolean(normalizeId(aFirst?.fid) && normalizeId(aFirst?.mid)
            && normalizeId(aSecond?.fid) && normalizeId(aSecond?.mid));
        const bHasBothParents = Boolean(normalizeId(bFirst?.fid) && normalizeId(bFirst?.mid)
            && normalizeId(bSecond?.fid) && normalizeId(bSecond?.mid));
        const aPaternalPath = aHasBothParents && a.sideA === 'paternal' && a.sideB === 'paternal';
        const bPaternalPath = bHasBothParents && b.sideA === 'paternal' && b.sideB === 'paternal';
        return a.totalGenerations - b.totalGenerations
            || Number(bPaternalPath) - Number(aPaternalPath)
            // For a paternal cousin branch with both grandparents reachable,
            // prefer the shared paternal grandfather over the grandmother.
            || (aPaternalPath && bPaternalPath
                ? (a.commonAncestor.gender === 'Nam' ? -1 : b.commonAncestor.gender === 'Nam' ? 1 : 0)
                : 0)
            || (a.sideA === 'paternal' ? -1 : b.sideA === 'paternal' ? 1 : 0)
            || String(a.commonAncestor.full_name || '').localeCompare(String(b.commonAncestor.full_name || ''), 'vi');
    });

    const closestRelationship = candidates[0];
    return {
        status: closestRelationship ? 'related' : 'no-recorded-path',
        first, second, relationships: closestRelationship ? [closestRelationship] : []
    };
}

module.exports = { findRelationship, getAncestorLineages, compareSeniority };

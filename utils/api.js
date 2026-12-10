const Member = require('../models/Member');
const { lunarToSolar } = require('../public/js/vietnamese-lunar-calendar');

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

const cleanGedcomValue = (value) => {
    if (value === null || value === undefined) return '';
    return String(value)
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/@/g, '@@');
};

const formatGedcomDate = (value) => {
    if (value === null || value === undefined) return '';
    const text = String(value).replace(/\s+/g, ' ').trim();
    if (/^\d{4}$/.test(text)) return text;

    const isoDate = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
    const localDate = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
    const match = isoDate
        ? { year: Number(isoDate[1]), month: Number(isoDate[2]), day: Number(isoDate[3]) }
        : localDate
            ? { year: Number(localDate[3]), month: Number(localDate[2]), day: Number(localDate[1]) }
            : null;
    if (!match) return text;

    const { year, month, day } = match;
    const isLeapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [31, isLeapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1]) {
        return text;
    }

    return `${day} ${MONTHS[month - 1]} ${year}`;
};

const formatGedcomLunarDate = value => {
    const text = String(value ?? '').trim();
    const isoDate = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
    const localDate = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
    const match = isoDate
        ? { year: Number(isoDate[1]), month: Number(isoDate[2]), day: Number(isoDate[3]) }
        : localDate
            ? { year: Number(localDate[3]), month: Number(localDate[2]), day: Number(localDate[1]) }
            : null;
    if (!match) return '';

    const solarDate = lunarToSolar(match.day, match.month, match.year);
    if (!solarDate) return '';
    return `${solarDate.day} ${MONTHS[solarDate.month - 1]} ${solarDate.year}`;
};

const appendText = (lines, level, tag, value) => {
    const text = cleanGedcomValue(value);
    if (!text) return;

    let prefix = `${level} ${tag} `;
    let maxBytes = 255 - Buffer.byteLength(prefix, 'utf8');
    let chunk = '';

    for (const character of text) {
        if (Buffer.byteLength(chunk + character, 'utf8') > maxBytes) {
            lines.push(prefix + chunk);
            prefix = `${level + 1} CONC `;
            maxBytes = 255 - Buffer.byteLength(prefix, 'utf8');
            chunk = '';
        }
        chunk += character;
    }

    lines.push(prefix + chunk);
};

const appendOptionalText = (lines, tag, value) => {
    if (value !== undefined && value !== null && value !== '') {
        appendText(lines, 1, tag, value);
    }
};

const getSex = (gender) => {
    const value = String(gender || '').trim().toLowerCase();
    if (['nữ', 'nu', 'female', 'f'].includes(value)) return 'F';
    if (['nam', 'male', 'm'].includes(value)) return 'M';
    return 'U';
};

const isAlive = (value) => {
    if (value === undefined || value === null || value === '') return true;
    return ![false, 0, '0', 'false', 'no'].includes(
        typeof value === 'string' ? value.trim().toLowerCase() : value
    );
};

const generateGedcom = (members) => {
    const people = [];
    const personById = new Map();
    const xrefById = new Map();

    for (const member of members || []) {
        if (!member || member.id === undefined || member.id === null) continue;
        const id = String(member.id).trim();
        if (!id || personById.has(id)) continue;

        const person = {
            source: member,
            id,
            xref: `I${people.length + 1}`,
            sex: getSex(member.gender),
            name: member.full_name || 'Unknown',
            alive: isAlive(member.is_live)
        };
        people.push(person);
        personById.set(id, person);
        xrefById.set(id, person.xref);
    }

    const families = [];
    const familyByParents = new Map();
    const familiesByPerson = new Map();
    const familyForChild = new Map();

    const ensureFamily = (husbandId, wifeId) => {
        if (husbandId && husbandId === wifeId) wifeId = null;
        const key = JSON.stringify([husbandId, wifeId].filter(Boolean).sort());
        let family = familyByParents.get(key);
        if (!family) {
            family = {
                xref: `F${families.length + 1}`,
                husbandId: husbandId || null,
                wifeId: wifeId || null,
                children: new Set()
            };
            families.push(family);
            familyByParents.set(key, family);
        }

        for (const personId of [family.husbandId, family.wifeId]) {
            if (!personId) continue;
            if (!familiesByPerson.has(personId)) familiesByPerson.set(personId, new Set());
            familiesByPerson.get(personId).add(family.xref);
        }
        return family;
    };

    for (const person of people) {
        const partner = personById.get(String(person.source.pid || '').trim());
        if (partner && partner.id !== person.id) {
            let husbandId;
            let wifeId;

            if (person.sex === 'F' && partner.sex !== 'F') {
                husbandId = partner.id;
                wifeId = person.id;
            } else if (partner.sex === 'F' && person.sex !== 'F') {
                husbandId = person.id;
                wifeId = partner.id;
            } else if (Number(person.xref.slice(1)) < Number(partner.xref.slice(1))) {
                husbandId = person.id;
                wifeId = partner.id;
            } else {
                husbandId = partner.id;
                wifeId = person.id;
            }

            ensureFamily(husbandId, wifeId);
        }

        const fatherId = xrefById.has(String(person.source.fid || '').trim())
            ? String(person.source.fid).trim()
            : null;
        const motherId = xrefById.has(String(person.source.mid || '').trim())
            ? String(person.source.mid).trim()
            : null;
        if (fatherId || motherId) {
            const family = ensureFamily(fatherId, motherId);
            family.children.add(person.id);
            familyForChild.set(person.id, family.xref);
        }
    }

    const lines = [
        '0 HEAD',
        '1 SOUR Family Tree Pro',
        '2 VERS 1.0',
        '1 GEDC',
        '2 VERS 5.5.1',
        '2 FORM LINEAGE-LINKED',
        '1 CHAR UTF-8',
        '1 SUBM @SUBM@',
        '0 @SUBM@ SUBM'
    ];
    appendText(lines, 1, 'NAME', 'Gia Phả Lê Công App');

    for (const person of people) {
        lines.push(`0 @${person.xref}@ INDI`);
        appendText(lines, 1, 'NAME', person.name);
        lines.push(`1 SEX ${person.sex}`);

        const birthDate = formatGedcomDate(person.source.birth_date);
        if (birthDate) {
            lines.push('1 BIRT');
            appendText(lines, 2, 'DATE', birthDate);
        }

        const deathDate = formatGedcomLunarDate(person.source.death_date);
        if (deathDate) {
            lines.push('1 DEAT');
            appendText(lines, 2, 'DATE', deathDate);
        } else if (!person.alive || person.source.death_date) {
            lines.push('1 DEAT Y');
        }
        appendOptionalText(lines, '_DEATH_LUNAR', person.source.death_date);

        appendOptionalText(lines, '_ID', person.id);
        appendOptionalText(lines, '_FID', person.source.fid);
        appendOptionalText(lines, '_MID', person.source.mid);
        appendOptionalText(lines, '_PID', person.source.pid);
        appendOptionalText(lines, '_IS_LIVE', person.alive ? '1' : '0');
        appendOptionalText(lines, '_BRANCH', person.source.branch);
        appendOptionalText(lines, '_GENERATION', person.source.generation);
        appendOptionalText(lines, '_ORDER', person.source.order);
        appendOptionalText(lines, '_PHONE', person.source.phone);
        appendOptionalText(lines, '_ADDRESS', person.source.address);
        appendOptionalText(lines, '_JOB', person.source.job);
        appendOptionalText(lines, '_NOTE', person.source.note);

        appendOptionalText(lines, 'PHON', person.source.phone);
        if (person.source.address !== undefined &&
            person.source.address !== null &&
            person.source.address !== '') {
            lines.push('1 RESI');
            appendText(lines, 2, 'ADDR', person.source.address);
        }
        appendOptionalText(lines, 'OCCU', person.source.job);
        appendOptionalText(lines, 'NOTE', person.source.note);
        const image = cleanGedcomValue(person.source.image);
        if (image) {
            lines.push('1 OBJE');
            appendText(lines, 2, 'FILE', image);
        }

        const parentFamily = familyForChild.get(person.id);
        if (parentFamily) lines.push(`1 FAMC @${parentFamily}@`);
        for (const familyXref of familiesByPerson.get(person.id) || []) {
            lines.push(`1 FAMS @${familyXref}@`);
        }
    }

    for (const family of families) {
        lines.push(`0 @${family.xref}@ FAM`);
        if (family.husbandId) lines.push(`1 HUSB @${xrefById.get(family.husbandId)}@`);
        if (family.wifeId) lines.push(`1 WIFE @${xrefById.get(family.wifeId)}@`);
        for (const childId of family.children) {
            lines.push(`1 CHIL @${xrefById.get(childId)}@`);
        }
    }

    lines.push('0 TRLR');
    return `${lines.join('\r\n')}\r\n`;
};

const exportToGEDCOM = async (req, res) => {
    try {
        const clanId = req.clan?._id;
        if (!clanId) {
            return res.status(400).json({ message: 'Không xác định được dòng họ cần xuất GEDCOM.' });
        }

        // Always scope the export explicitly. Never rely only on implicit tenant middleware.
        const members = await Member.find({ clanId }).sort({ generation: 1, order: 1, id: 1 }).lean();
        if (!members.length) {
            return res.status(404).json({ message: 'Dòng họ hiện chưa có dữ liệu thành viên để xuất.' });
        }

        const gedcom = generateGedcom(members);
        const date = new Date().toISOString().slice(0, 10);
        const safeClanName = String(req.clan?.name || 'GiaPha')
            .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'GiaPha';

        res.set('Content-Type', 'text/plain; charset=utf-8');
        res.set('Content-Disposition', `attachment; filename="${safeClanName}_${date}.ged"`);
        res.set('X-GEDCOM-Member-Count', String(members.length));
        res.send(gedcom);
    } catch (error) {
        console.error('Lỗi khi xuất GEDCOM:', error);
        res.status(500).json({ message: 'Lỗi server khi xuất file GEDCOM.' });
    }
};

module.exports = { exportToGEDCOM, generateGedcom };

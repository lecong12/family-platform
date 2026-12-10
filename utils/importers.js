﻿const fs = require('fs');
const csv = require('csv-parser');
const xlsx = require('xlsx');
const Member = require('../models/Member');
const mongoose = require('mongoose');

// Hàm hỗ trợ lấy dữ liệu từ nhiều tên cột khác nhau (Tiếng Anh/Tiếng Việt)
const getCol = (row, keys, defaultVal = null) => {
    const rowKeys = Object.keys(row);
    for (const key of keys) {
        // So sánh không phân biệt hoa thường và khoảng trắng thừa
        const match = rowKeys.find(k => k.trim().toLowerCase() === key.toLowerCase());
        if (match && row[match] !== undefined && row[match] !== null && String(row[match]).trim() !== '') {
            return String(row[match]).trim(); // Chuyển sang chuỗi để tránh lỗi với ID dạng số
        }
    }
    return defaultVal;
};

// Hàm lưu thành viên (dùng chung cho cả CSV và Excel)
const saveMember = async (row) => {
    // Xử lý giới tính: Các biến thể của "Nữ" sẽ là "Nữ", còn lại mặc định là "Nam"
    const val = getCol(row, ['gender', 'sex', 'giới tính', 'phái', 'gioi tinh']);
    let gender;
    const s = (val || '').trim().toLowerCase();

    if (s === 'nữ' || ['nu', 'female', 'f', 'gái', 'bà', 'mẹ'].some(k => s.includes(k))) {
        gender = 'Nữ';
    } else {
        gender = 'Nam'; // Mặc định là 'Nam' cho các trường hợp còn lại (nam, male, trống...)
    }
    
    const memberData = {
        id: getCol(row, ['id', 'mã', 'ma', 'code', 'stt', 'mã thành viên']) || 'M' + Date.now() + Math.random().toString(36).substr(2, 5),
        full_name: getCol(row, ['full_name', 'name', 'họ tên', 'tên', 'hoten', 'họ và tên', 'fullname'], 'Unknown'),
        gender: gender,
        fid: getCol(row, ['fid', 'father_id', 'id cha', 'cha', 'ma cha', 'mã cha', 'father', 'bố', 'id bố', 'mã bố', 'bo'], null),
        mid: getCol(row, ['mid', 'mother_id', 'id mẹ', 'mẹ', 'ma me', 'mã mẹ', 'ma mẹ', 'mother'], null),
        pid: getCol(row, ['pid', 'partner_id', 'id vợ/chồng', 'vợ/chồng', 'vợ chồng', 'ma vo chong', 'mã vợ chồng', 'partner', 'spouse'], null),
        generation: parseInt(getCol(row, ['generation', 'gen', 'đời', 'thế hệ'], 1)) || 1,
        order: parseInt(getCol(row, ['order', 'stt', 'thứ tự'], 1)) || 1,
        branch: getCol(row, ['branch', 'nhánh', 'chi'], 'Gốc'),
        birth_date: getCol(row, ['birth_date', 'birth', 'ngày sinh', 'ngay sinh', 'dob'], ''),
        death_date: getCol(row, ['death_date', 'death', 'ngày mất', 'ngay mat', 'dod'], ''),
        is_live: getCol(row, ['is_live', 'is_alive', 'alive', 'còn sống', 'con song'], '1') !== '0',
        address: getCol(row, ['address', 'adress', 'địa chỉ', 'dia chi'], ''),
        phone: getCol(row, ['phone', 'mobile', 'sđt', 'số điện thoại', 'tel'], ''),
        job: getCol(row, ['job', 'nghề nghiệp', 'nghe nghiep', 'công việc'], ''),
        biography: getCol(row, ['biography', 'life_story', 'lifestory', 'tiểu sử', 'tiểusử', 'tieusu', 'tiểu sử cuộc đời', 'tiểusửcuộcđời', 'tieusucuocdoi'], ''),
        note: getCol(row, ['note', 'ghi chú', 'ghi chu', 'notes'], ''),
        image: getCol(row, ['image', 'photo', 'avatar', 'ảnh', 'anh', 'hình', 'hinh', 'url'], '')
    };
    if (memberData.full_name !== 'Unknown') {
        await Member.findOneAndUpdate({ id: memberData.id }, memberData, { upsert: true, new: true });
        return 1;
    }
    return 0;
};

const importCSV = (filePath) => {
    return new Promise((resolve, reject) => {
        const results = [];
        fs.createReadStream(filePath)
            .pipe(csv())
            .on('data', (data) => results.push(data))
            .on('end', async () => {
                try {
                    let total = 0;
                    let orphans = 0;
                    for (const row of results) {
                        const savedCount = await saveMember(row);
                        if (savedCount > 0) {
                            total++;
                            // Kiểm tra xem thành viên này có bị "mồ côi" không
                            const generation = parseInt(getCol(row, ['generation', 'gen', 'đời', 'thế hệ'], 1)) || 1;
                            const fid = getCol(row, ['fid', 'father_id', 'id cha', 'cha', 'ma cha', 'mã cha', 'father', 'bố', 'id bố', 'mã bố', 'bo'], null);
                            const mid = getCol(row, ['mid', 'mother_id', 'id mẹ', 'mẹ', 'ma me', 'mã mẹ', 'ma mẹ', 'mother'], null);

                            // Một thành viên được coi là "mồ côi" nếu thuộc đời > 1 nhưng không có thông tin cha hoặc mẹ trong file
                            if (generation > 1 && !fid && !mid) {
                                orphans++;
                            }
                        }
                    }
                    // Trả về một object chứa nhiều thông tin hơn là chỉ một con số
                    resolve({ total, orphans });
                } catch (err) { reject(err); }
            })
            .on('error', reject);
    });
};

const importExcel = async (filePath) => {
    try {
        const workbook = xlsx.readFile(filePath);
        const sheetName = workbook.SheetNames[0]; // Lấy sheet đầu tiên
        const sheet = workbook.Sheets[sheetName];
        const data = xlsx.utils.sheet_to_json(sheet);
        
        let count = 0;
        for (const row of data) {
            count += await saveMember(row);
        }
        return count;
    } catch (err) { throw err; }
};


const GEDCOM_MONTHS = { JAN:'01', FEB:'02', MAR:'03', APR:'04', MAY:'05', JUN:'06', JUL:'07', AUG:'08', SEP:'09', OCT:'10', NOV:'11', DEC:'12' };
const MAX_GEDCOM_MEMBERS = 5000;
const gedcomNodeText = node => {
    if (!node) return '';
    let value = String(node.value || '');
    for (const child of node.children || []) {
        if (child.tag === 'CONC') value += gedcomNodeText(child);
        else if (child.tag === 'CONT') value += '\n' + gedcomNodeText(child);
    }
    return value.replace(/@@/g, '@').trim();
};
const gedcomChild = (node, tag) => (node?.children || []).find(child => child.tag === tag);
const gedcomChildren = (node, tag) => (node?.children || []).filter(child => child.tag === tag);
const gedcomRef = value => String(value || '').trim().replace(/^@|@$/g, '');
function parseGedcomDate(value) {
    const text = String(value || '').trim().toUpperCase();
    if (!text) return '';
    if (/^\d{4}$/.test(text)) return text;
    const match = /^(\d{1,2})\s+([A-Z]{3})\s+(\d{4})$/.exec(text);
    if (match && GEDCOM_MONTHS[match[2]]) return match[3] + '-' + GEDCOM_MONTHS[match[2]] + '-' + match[1].padStart(2, '0');
    const monthYear = /^([A-Z]{3})\s+(\d{4})$/.exec(text);
    if (monthYear && GEDCOM_MONTHS[monthYear[1]]) return monthYear[2] + '-' + GEDCOM_MONTHS[monthYear[1]];
    return text;
}
function parseGedcom(content) {
    if (typeof content !== 'string' || !content.trim()) throw new Error('Tệp GEDCOM trống hoặc không hợp lệ.');
    const records = [], stack = [];
    const lines = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
    for (let lineNo = 0; lineNo < lines.length; lineNo++) {
        const line = lines[lineNo].trimEnd();
        if (!line.trim()) continue;
        const match = /^(\d+)\s+(?:(@[^@]+@)\s+)?([A-Za-z0-9_]+)(?:\s+(.*))?$/.exec(line);
        if (!match) throw new Error('Dòng GEDCOM không đúng cấu trúc tại dòng ' + (lineNo + 1) + '.');
        const level = Number(match[1]);
        const node = { level, xref: match[2] || null, tag: match[3].toUpperCase(), value: match[4] || '', children: [] };
        if (level === 0) { records.push(node); stack.length = 0; stack[0] = node; }
        else {
            const parent = stack[level - 1];
            if (!parent) throw new Error('Cấp lồng GEDCOM không hợp lệ tại dòng ' + (lineNo + 1) + '.');
            parent.children.push(node); stack[level] = node; stack.length = level + 1;
        }
    }
    if (!records.some(record => record.tag === 'HEAD')) throw new Error('Tệp GEDCOM thiếu bản ghi HEAD.');
    if (!records.some(record => record.tag === 'TRLR')) throw new Error('Tệp GEDCOM thiếu bản ghi kết thúc TRLR.');
    const individuals = records.filter(record => record.tag === 'INDI');
    if (!individuals.length) throw new Error('Không tìm thấy hồ sơ INDI trong tệp GEDCOM.');
    if (individuals.length > MAX_GEDCOM_MEMBERS) throw new Error('Tệp GEDCOM vượt giới hạn 5.000 thành viên.');
    const members = [], idSet = new Set(), xrefSet = new Set(), idByXref = new Map(), personById = new Map();
    for (const individual of individuals) {
        const customId = gedcomNodeText(gedcomChild(individual, '_ID'));
        const id = customId || gedcomRef(individual.xref);
        const fullName = gedcomNodeText(gedcomChild(individual, 'NAME')).replace(/\//g, '').replace(/\s+/g, ' ').trim();
        if (!id) throw new Error('Có hồ sơ INDI không có mã thành viên hoặc XREF.');
        if (!fullName) throw new Error('Hồ sơ thành viên ' + id + ' không có họ tên.');
        if (idSet.has(id)) throw new Error('Tệp GEDCOM có mã thành viên trùng: ' + id + '.');
        idSet.add(id);
        if (individual.xref) {
            const xref = gedcomRef(individual.xref);
            if (xrefSet.has(xref)) throw new Error('Tệp GEDCOM có XREF thành viên trùng: ' + xref + '.');
            xrefSet.add(xref);
            idByXref.set(xref, id);
        }
        const birth = gedcomChild(individual, 'BIRT'), death = gedcomChild(individual, 'DEAT');
        const birthDate = parseGedcomDate(gedcomNodeText(gedcomChild(birth, 'DATE')));
        const deathLunar = gedcomNodeText(gedcomChild(individual, '_DEATH_LUNAR'));
        const deathDate = deathLunar || parseGedcomDate(gedcomNodeText(gedcomChild(death, 'DATE')));
        const sex = gedcomNodeText(gedcomChild(individual, 'SEX')).toUpperCase();
        const address = gedcomNodeText(gedcomChild(individual, '_ADDRESS')) || gedcomNodeText(gedcomChild(gedcomChild(individual, 'RESI'), 'ADDR'));
        const job = gedcomNodeText(gedcomChild(individual, '_JOB')) || gedcomNodeText(gedcomChild(individual, 'OCCU'));
        const phone = gedcomNodeText(gedcomChild(individual, '_PHONE')) || gedcomNodeText(gedcomChild(individual, 'PHON'));
        const image = gedcomNodeText(gedcomChild(gedcomChild(individual, 'OBJE'), 'FILE'));
        const note = gedcomNodeText(gedcomChild(individual, '_NOTE')) || gedcomNodeText(gedcomChild(individual, 'NOTE'));
        const liveValue = gedcomNodeText(gedcomChild(individual, '_IS_LIVE'));
        const generationNode = gedcomChild(individual, '_GENERATION') || gedcomChild(individual, '_GEN') || gedcomChild(individual, 'GENERATION') || gedcomChild(individual, 'GEN');
        const generationText = gedcomNodeText(generationNode);
        const generation = generationText === '' ? 1 : Number(generationText);
        if (!Number.isInteger(generation) || generation < 0 || generation > 1000) throw new Error('Số thế hệ không hợp lệ ở thành viên ' + id + ': ' + generationText + '.');
        const orderNode = gedcomChild(individual, '_ORDER') || gedcomChild(individual, 'ORDER');
        const orderText = gedcomNodeText(orderNode);
        const order = orderText === '' ? 1 : Number(orderText);
        if (!Number.isInteger(order) || order < 0) throw new Error('Thứ tự thành viên không hợp lệ ở thành viên ' + id + ': ' + orderText + '.');
        const member = {
            id, full_name: fullName, gender: sex === 'F' ? 'Nữ' : 'Nam',
            birth_date: birthDate, death_date: deathDate,
            birth_calendar: birthDate ? 'solar' : '',
            death_calendar: deathLunar ? 'lunar' : (deathDate ? 'solar' : ''),
            // Keep unknown alive/deceased status undefined so an incomplete GEDCOM
            // cannot accidentally mark an existing deceased member as alive.
            is_live: liveValue ? !['0', 'FALSE', 'NO'].includes(liveValue.toUpperCase()) : (death ? false : undefined),
            fid: gedcomNodeText(gedcomChild(individual, '_FID')),
            mid: gedcomNodeText(gedcomChild(individual, '_MID')),
            pid: gedcomNodeText(gedcomChild(individual, '_PID')),
            branch: gedcomNodeText(gedcomChild(individual, '_BRANCH')) || 'Gốc',
            generation,
            order,
            phone, address, job, note, image
        };
        members.push(member); personById.set(id, member);
    }
    const familyXrefs = new Set();
    for (const family of records.filter(record => record.tag === 'FAM')) {
        if (family.xref) { const familyXref = gedcomRef(family.xref); if (familyXrefs.has(familyXref)) throw new Error('Tệp GEDCOM có mã gia đình trùng: ' + familyXref + '.'); familyXrefs.add(familyXref); }
        const husbandRef = gedcomRef(gedcomNodeText(gedcomChild(family, 'HUSB')));
        const wifeRef = gedcomRef(gedcomNodeText(gedcomChild(family, 'WIFE')));
        const husband = husbandRef ? idByXref.get(husbandRef) : null;
        const wife = wifeRef ? idByXref.get(wifeRef) : null;
        if (husbandRef && !husband) throw new Error('FAM tham chiếu người chồng không tồn tại: ' + husbandRef + '.');
        if (wifeRef && !wife) throw new Error('FAM tham chiếu người vợ không tồn tại: ' + wifeRef + '.');
        if (husband && wife && husband !== wife) {
            if (!personById.get(husband).pid) personById.get(husband).pid = wife;
            if (!personById.get(wife).pid) personById.get(wife).pid = husband;
        }
        for (const childNode of gedcomChildren(family, 'CHIL')) {
            const childId = idByXref.get(gedcomRef(gedcomNodeText(childNode)));
            if (!childId) throw new Error('FAM tham chiếu đến thành viên không tồn tại trong GEDCOM.');
            const child = personById.get(childId);
            if (husband && child.fid && child.fid !== husband) throw new Error('Quan hệ cha không thống nhất ở thành viên ' + child.id + '.');
            if (wife && child.mid && child.mid !== wife) throw new Error('Quan hệ mẹ không thống nhất ở thành viên ' + child.id + '.');
            if (husband && !child.fid) child.fid = husband;
            if (wife && !child.mid) child.mid = wife;
        }
    }
    for (const member of members) for (const field of ['fid', 'mid', 'pid']) {
        const relatedId = String(member[field] || '').trim();
        if (relatedId && idByXref.has(gedcomRef(relatedId))) member[field] = idByXref.get(gedcomRef(relatedId));
    }
    const relationshipIds = new Set();
    for (const member of members) {
        if (member.fid && member.fid === member.id) throw new Error('Thành viên không thể tự là cha của chính mình: ' + member.id + '.');
        if (member.mid && member.mid === member.id) throw new Error('Thành viên không thể tự là mẹ của chính mình: ' + member.id + '.');
        if (member.pid && member.pid === member.id) throw new Error('Thành viên không thể là vợ/chồng của chính mình: ' + member.id + '.');
        if (member.fid && member.mid && member.fid === member.mid) throw new Error('Một mã thành viên không thể đồng thời là cha và mẹ: ' + member.id + '.');
        for (const field of ['fid', 'mid', 'pid']) { const relatedId = String(member[field] || '').trim(); if (relatedId) relationshipIds.add(relatedId); }
    }
    return { members, relationshipIds: [...relationshipIds] };
}
const buildGedcomBulkOperations = (members, clanId) => {
    if (!mongoose.isValidObjectId(clanId)) {
        throw new Error('Thiếu hoặc mã dòng họ không hợp lệ khi nhập GEDCOM.');
    }
    const scopedClanId = new mongoose.Types.ObjectId(String(clanId));
    return members.map(member => {
        // GEDCOM files are often partial. Do not erase existing values just because
        // an optional tag was absent from the source file.
        const setFields = Object.fromEntries(
            Object.entries(member).filter(([, value]) =>
                value !== undefined && value !== null && value !== ''
            )
        );
        return {
            updateOne: {
                // Scope the match itself so an import can never update another tenant.
                filter: { id: member.id, clanId: scopedClanId },
                update: {
                    $set: setFields,
                    // Explicitly persist tenant ownership; do not depend on bulkWrite middleware.
                    $setOnInsert: { clanId: scopedClanId }
                },
                upsert: true
            }
        };
    });
};

const importGedcom = async (filePath, options = {}) => {
    const clanId = options.clanId;
    if (!mongoose.isValidObjectId(clanId)) {
        throw new Error('Không xác định được dòng họ đích. Dữ liệu GEDCOM chưa được ghi.');
    }
    const scopedClanId = new mongoose.Types.ObjectId(String(clanId));
    const parsed = parseGedcom(fs.readFileSync(filePath, 'utf8'));
    const incomingIds = new Set(parsed.members.map(member => member.id));
    const externalIds = parsed.relationshipIds.filter(id => !incomingIds.has(id));
    if (externalIds.length) {
        const existing = await Member.find({ id: { $in: externalIds }, clanId: scopedClanId }).select('id').lean();
        const existingIds = new Set(existing.map(member => String(member.id)));
        const missing = externalIds.filter(id => !existingIds.has(id));
        if (missing.length) throw new Error('GEDCOM có ' + missing.length + ' liên kết cha/mẹ/vợ/chồng không tìm thấy trong tệp hoặc dòng họ hiện tại. Ví dụ: ' + missing.slice(0, 5).join(', '));
    }
    const operations = buildGedcomBulkOperations(parsed.members, scopedClanId);
    const session = await mongoose.startSession();
    let result;
    try {
        await session.withTransaction(async () => {
            result = await Member.bulkWrite(operations, { ordered: true, session });
            const persisted = await Member.countDocuments({
                clanId: scopedClanId,
                id: { $in: [...incomingIds] }
            }).session(session);
            if (persisted !== parsed.members.length) {
                throw new Error('Đã ghi GEDCOM nhưng kiểm tra lại số bản ghi theo dòng họ không khớp. Giao dịch đã được hoàn tác.');
            }
        });
    } finally {
        await session.endSession();
    }
    return {
        total: parsed.members.length, inserted: result?.upsertedCount || 0,
        updated: result?.modifiedCount || 0,
        verified: parsed.members.length,
        clanId: String(scopedClanId),
        orphans: parsed.members.filter(member => Number(member.generation) > 1 && !member.fid && !member.mid).length
    };
};

module.exports = { importCSV, importExcel, importGedcom, parseGedcom, buildGedcomBulkOperations };
const test = require('node:test');
const assert = require('node:assert/strict');
const { generateGedcom } = require('../utils/api');

test('exports valid GEDCOM records and family relationships', () => {
    const gedcom = generateGedcom([
        {
            id: 'father@1',
            full_name: 'Nguyễn @Ông@\n0 @INJECTED@ INDI',
            gender: 'Nam',
            pid: 'mother 2',
            birth_date: '1980-02-29',
            death_date: '',
            is_live: false,
            branch: 'Chi @Một',
            generation: 3,
            order: 0,
            phone: '0900123456',
            address: 'Hà Nội',
            job: 'Kỹ sư',
            note: 'Ghi chú @ riêng',
            image: 'https://example.test/image.jpg'
        },
        {
            id: 'mother 2',
            full_name: 'Trần Bà',
            gender: 'Nữ',
            pid: 'father@1'
        },
        {
            id: 'child 3',
            full_name: 'Nguyễn Con',
            gender: 'Nam',
            fid: 'father@1',
            mid: 'mother 2',
            death_date: '1/1/2024',
            is_live: false
        }
    ]);

    assert.match(gedcom, /^0 HEAD\r\n/m);
    assert.match(gedcom, /^2 VERS 5\.5\.1\r\n/m);
    assert.match(gedcom, /^1 CHAR UTF-8\r\n/m);
    assert.match(gedcom, /^0 TRLR\r\n$/m);
    assert.match(gedcom, /^1 NAME Nguyễn @@Ông@@ 0 @@INJECTED@@ INDI\r\n/m);
    assert.match(gedcom, /^2 DATE 29 FEB 1980\r\n/m);
    assert.match(gedcom, /^1 DEAT Y\r\n/m);
    assert.match(gedcom, /^1 SEX M\r\n/m);
    assert.match(gedcom, /^2 DATE 10 FEB 2024\r\n/m);
    assert.match(gedcom, /^1 _DEATH_LUNAR 1\/1\/2024\r\n/m);
    assert.match(gedcom, /^1 _IS_LIVE 0\r\n/m);
    assert.match(gedcom, /^1 _ID father@@1\r\n/m);
    assert.match(gedcom, /^1 _PID mother 2\r\n/m);
    assert.match(gedcom, /^1 _BRANCH Chi @@Một\r\n/m);
    assert.match(gedcom, /^1 _GENERATION 3\r\n/m);
    assert.match(gedcom, /^1 _ORDER 0\r\n/m);
    assert.match(gedcom, /^1 _PHONE 0900123456\r\n/m);
    assert.match(gedcom, /^1 _ADDRESS Hà Nội\r\n/m);
    assert.match(gedcom, /^1 _JOB Kỹ sư\r\n/m);
    assert.match(gedcom, /^1 _NOTE Ghi chú @@ riêng\r\n/m);
    assert.doesNotMatch(gedcom, /_RECORD|_KIND SOURCE|_KIND MEMORY/);
    assert.match(gedcom, /^1 PHON 0900123456\r\n/m);
    assert.match(gedcom, /^1 RESI\r\n2 ADDR Hà Nội\r\n/m);
    assert.match(gedcom, /^1 OCCU Kỹ sư\r\n/m);
    assert.match(gedcom, /^1 NOTE Ghi chú @@ riêng\r\n/m);
    assert.match(gedcom, /^2 FILE https:\/\/example\.test\/image\.jpg\r\n/m);
    assert.match(gedcom, /^1 FAMS @F1@\r\n/m);
    assert.match(gedcom, /^0 @I2@ INDI[\s\S]*?1 FAMS @F1@\r\n/m);
    assert.match(gedcom, /^1 FAMC @F1@\r\n/m);
    assert.match(gedcom, /^1 HUSB @I1@\r\n/m);
    assert.match(gedcom, /^1 WIFE @I2@\r\n/m);
    assert.match(gedcom, /^1 CHIL @I3@\r\n/m);
    assert.equal((gedcom.match(/^0 @F\d+@ FAM$/gm) || []).length, 1);
    assert.doesNotMatch(gedcom, /@Ifather@1@/);
    assert.doesNotMatch(gedcom, /^0 @INJECTED@ INDI/m);
});

test('exports multiple spouse families and links children to their biological parents', () => {
    const gedcom = generateGedcom([
        { id: 'father', full_name: 'Father', gender: 'Nam', pid: 'wife-1' },
        { id: 'wife-1', full_name: 'Wife One', gender: 'Nữ', pid: 'father' },
        { id: 'wife-2', full_name: 'Wife Two', gender: 'Nữ', pid: 'father' },
        { id: 'child-1', full_name: 'Child One', gender: 'Nam', fid: 'father', mid: 'wife-1' },
        { id: 'child-2', full_name: 'Child Two', gender: 'Nữ', fid: 'father', mid: 'wife-2' }
    ]);

    assert.match(gedcom, /^0 @F1@ FAM\r\n1 HUSB @I1@\r\n1 WIFE @I2@\r\n1 CHIL @I4@\r\n/m);
    assert.match(gedcom, /^0 @F2@ FAM\r\n1 HUSB @I1@\r\n1 WIFE @I3@\r\n1 CHIL @I5@\r\n/m);
    assert.match(gedcom, /^0 @I1@ INDI[\s\S]*?1 FAMS @F1@\r\n1 FAMS @F2@\r\n/m);
    assert.match(gedcom, /^0 @I4@ INDI[\s\S]*?1 FAMC @F1@\r\n/m);
    assert.match(gedcom, /^0 @I5@ INDI[\s\S]*?1 FAMC @F2@\r\n/m);
    assert.equal((gedcom.match(/^0 @F\d+@ FAM$/gm) || []).length, 2);
});

test('exports birth and death dates in GEDCOM format from supported member date inputs', () => {
    const gedcom = generateGedcom([
        { id: 'person-1', full_name: 'Leap Year', birth_date: '29/02/2000', death_date: '1/1/2024' },
        { id: 'person-2', full_name: 'Year Only', birth_date: '1980' }
    ]);

    assert.match(gedcom, /^0 @I1@ INDI\r\n1 NAME Leap Year\r\n1 SEX U\r\n1 BIRT\r\n2 DATE 29 FEB 2000\r\n1 DEAT\r\n2 DATE 10 FEB 2024\r\n1 _DEATH_LUNAR 1\/1\/2024\r\n/m);
    assert.match(gedcom, /^0 @I2@ INDI\r\n1 NAME Year Only\r\n1 SEX U\r\n1 BIRT\r\n2 DATE 1980\r\n/m);
    assert.doesNotMatch(gedcom, /^0 @I2@ INDI[\s\S]*?1 DEAT/m);
});

test('omits unresolved parent references and duplicate member IDs', () => {
    const gedcom = generateGedcom([
        { id: 'parent', full_name: 'Parent', gender: 'unknown' },
        { id: 'child', full_name: 'Child', fid: 'parent', mid: 'missing', generation: 0 },
        { id: 'child', full_name: 'Duplicate' },
        { full_name: 'No ID' }
    ]);

    assert.match(gedcom, /^1 SEX U\r\n/m);
    assert.match(gedcom, /^1 FAMC @F1@\r\n/m);
    assert.match(gedcom, /^1 HUSB @I1@\r\n/m);
    assert.match(gedcom, /^1 CHIL @I2@\r\n/m);
    assert.match(gedcom, /^1 _FID parent\r\n/m);
    assert.match(gedcom, /^1 _MID missing\r\n/m);
    assert.match(gedcom, /^1 _GENERATION 0\r\n/m);
    assert.doesNotMatch(gedcom, /Duplicate|No ID|@I3@/);
});

test('wraps long UTF-8 text without exceeding GEDCOM line length', () => {
    const gedcom = generateGedcom([
        { id: '1', full_name: 'Person', note: 'ế'.repeat(300) }
    ]);
    const lines = gedcom.split('\r\n').filter(Boolean);

    assert.ok(lines.some(line => line.startsWith('2 CONC ')));
    assert.ok(lines.every(line => Buffer.byteLength(line, 'utf8') <= 255));
});


test('imports Family Platform GEDCOM while preserving member IDs, parents, spouses and extended fields', () => {
    const { parseGedcom } = require('../utils/importers');
    const source = generateGedcom([
        { id: 'father-1', full_name: 'Nguyễn Văn Cha', gender: 'Nam', pid: 'mother-1', branch: 'Chi Một', generation: 2, order: 3, phone: '0900', address: 'Huế', job: 'Kỹ sư', note: 'Ghi chú' },
        { id: 'mother-1', full_name: 'Trần Thị Mẹ', gender: 'Nữ', pid: 'father-1' },
        { id: 'child-1', full_name: 'Nguyễn Văn Con', gender: 'Nam', fid: 'father-1', mid: 'mother-1', generation: 3, death_date: '1/1/2024', is_live: false }
    ]);
    const parsed = parseGedcom(source);
    const father = parsed.members.find(member => member.id === 'father-1');
    const child = parsed.members.find(member => member.id === 'child-1');
    assert.equal(parsed.members.length, 3);
    assert.equal(father.pid, 'mother-1');
    assert.equal(father.branch, 'Chi Một');
    assert.equal(father.generation, 2);
    assert.equal(father.phone, '0900');
    assert.equal(father.address, 'Huế');
    assert.equal(father.job, 'Kỹ sư');
    assert.equal(father.note, 'Ghi chú');
    assert.equal(child.fid, 'father-1');
    assert.equal(child.mid, 'mother-1');
    assert.equal(child.death_date, '1/1/2024');
    assert.equal(child.death_calendar, 'lunar');
    assert.equal(child.is_live, false);
});

test('imports standard GEDCOM family links and dates when Family Platform extension tags are absent', () => {
    const { parseGedcom } = require('../utils/importers');
    const gedcom = [
        '0 HEAD', '1 GEDC', '2 VERS 5.5.1',
        '0 @I1@ INDI', '1 NAME John /Smith/', '1 SEX M',
        '0 @I2@ INDI', '1 NAME Jane /Smith/', '1 SEX F',
        '0 @I3@ INDI', '1 NAME Child /Smith/', '1 BIRT', '2 DATE 29 FEB 2000',
        '0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @I2@', '1 CHIL @I3@', '0 TRLR'
    ].join('\r\n');
    const parsed = parseGedcom(gedcom);
    const child = parsed.members.find(member => member.id === 'I3');
    assert.equal(child.full_name, 'Child Smith');
    assert.equal(child.birth_date, '2000-02-29');
    assert.equal(child.fid, 'I1');
    assert.equal(child.mid, 'I2');
    assert.equal(parsed.members.find(member => member.id === 'I1').pid, 'I2');
});

test('rejects duplicate GEDCOM member IDs and malformed relationship references', () => {
    const { parseGedcom } = require('../utils/importers');
    const duplicate = ['0 HEAD', '0 @I1@ INDI', '1 NAME One', '1 _ID DUP', '0 @I2@ INDI', '1 NAME Two', '1 _ID DUP', '0 TRLR'].join('\n');
    assert.throws(() => parseGedcom(duplicate), /mã thành viên trùng/);
    const broken = ['0 HEAD', '0 @I1@ INDI', '1 NAME One', '0 @F1@ FAM', '1 CHIL @MISSING@', '0 TRLR'].join('\n');
    assert.throws(() => parseGedcom(broken), /không tồn tại/);
});


test('builds GEDCOM upserts explicitly scoped to the target clan', () => {
    const { buildGedcomBulkOperations } = require('../utils/importers');
    const clanId = '6b19a40fb7c53f02bfb27607';
    const operations = buildGedcomBulkOperations([
        { id: 'I1', full_name: 'Nguyễn Văn A' },
        { id: 'I2', full_name: 'Nguyễn Văn B' }
    ], clanId);
    assert.equal(operations.length, 2);
    for (const operation of operations) {
        assert.equal(operation.updateOne.filter.clanId.toString(), clanId);
        assert.equal(operation.updateOne.update.$setOnInsert.clanId.toString(), clanId);
        assert.equal(operation.updateOne.upsert, true);
    }
    assert.throws(() => buildGedcomBulkOperations([{ id: 'I1' }], null), /mã dòng họ không hợp lệ/);
});

test('partial GEDCOM imports do not overwrite existing optional data with empty values', () => {
    const { buildGedcomBulkOperations } = require('../utils/importers');
    const operations = buildGedcomBulkOperations([{
        id: 'I1', full_name: 'Nguyễn Văn A', fid: '', mid: null,
        pid: undefined, phone: '', address: 'Huế', is_live: undefined
    }], '6b19a40fb7c53f02bfb27607');
    const set = operations[0].updateOne.update.$set;
    assert.equal(set.full_name, 'Nguyễn Văn A');
    assert.equal(set.address, 'Huế');
    assert.equal(Object.hasOwn(set, 'fid'), false);
    assert.equal(Object.hasOwn(set, 'mid'), false);
    assert.equal(Object.hasOwn(set, 'pid'), false);
    assert.equal(Object.hasOwn(set, 'phone'), false);
    assert.equal(Object.hasOwn(set, 'is_live'), false);
});

test('imports generation from _GEN, _GENERATION and standard aliases without coercing zero to one', () => {
    const { parseGedcom } = require('../utils/importers');
    const source = [
        '0 HEAD',
        '0 @I1@ INDI', '1 NAME Person One', '1 _GEN 7', '1 _ORDER 0',
        '0 @I2@ INDI', '1 NAME Person Two', '1 _GENERATION 8',
        '0 @I3@ INDI', '1 NAME Person Three', '1 GENERATION 9',
        '0 @I4@ INDI', '1 NAME Person Four', '1 GEN 10',
        '0 TRLR'
    ].join('\\n');
    const parsed = parseGedcom(source);
    assert.deepEqual(parsed.members.map(member => member.generation), [7, 8, 9, 10]);
    assert.equal(parsed.members[0].order, 0);
});

test('rejects invalid generation values instead of silently resetting them to generation one', () => {
    const { parseGedcom } = require('../utils/importers');
    const source = ['0 HEAD', '0 @I1@ INDI', '1 NAME Person', '1 _GEN not-a-number', '0 TRLR'].join('\\n');
    assert.throws(() => parseGedcom(source), /Số thế hệ không hợp lệ/);
});

test('rejects unresolved standard GEDCOM husband and wife references', () => {
    const { parseGedcom } = require('../utils/importers');
    const source = ['0 HEAD', '0 @I1@ INDI', '1 NAME Person', '0 @F1@ FAM', '1 HUSB @MISSING@', '0 TRLR'].join('\\n');
    assert.throws(() => parseGedcom(source), /người chồng không tồn tại/);
});

test('normalizes custom relationship tags that reference GEDCOM XREF identifiers', () => {
    const { parseGedcom } = require('../utils/importers');
    const source = [
        '0 HEAD',
        '0 @I1@ INDI', '1 NAME Father',
        '0 @I2@ INDI', '1 NAME Child', '1 _FID @I1@',
        '0 TRLR'
    ].join('\\n');
    const parsed = parseGedcom(source);
    assert.equal(parsed.members.find(member => member.id === 'I2').fid, 'I1');
});

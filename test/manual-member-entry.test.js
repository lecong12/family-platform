const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../public/js/main.js'), 'utf8');

test('manual member form explains GEDCOM is optional and supports continued family entry', () => {
    assert.match(source, /Nhập thủ công — không cần GEDCOM/);
    assert.match(source, /Mã thành viên được cấp tự động/);
    assert.match(source, /Thêm và Tiếp/);
});

test('manual member creation warns about likely duplicate records before saving', () => {
    assert.match(source, /Cảnh báo hồ sơ có khả năng trùng trước khi thêm thủ công/);
    assert.match(source, /normalizeVietnameseSearchText\(member\.full_name\)/);
    assert.match(source, /Bạn đã kiểm tra và vẫn muốn tạo thành viên mới/);
});

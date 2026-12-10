const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('GEDCOM export is explicitly scoped to the active clan', () => {
    const source = fs.readFileSync(path.join(__dirname, '../utils/api.js'), 'utf8');
    assert.match(source, /const clanId = req\.clan\?\._id/);
    assert.match(source, /Member\.find\(\{ clanId \}\)/);
    assert.doesNotMatch(source, /Member\.find\(\)\.lean\(\)/);
});

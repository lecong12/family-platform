const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeImagePath } = require('../utils/image-path');

test('never returns Base64 image data as an image path', () => {
    assert.equal(normalizeImagePath('data:image/png;base64,QUJDRA=='), '');
});

test('preserves secure remote image URLs', () => {
    assert.equal(normalizeImagePath('https://cdn.example.com/photo.jpg'), 'https://cdn.example.com/photo.jpg');
});

test('normalizes local public and uploads paths', () => {
    assert.equal(normalizeImagePath('public/images/photo.jpg'), '/images/photo.jpg');
    assert.equal(normalizeImagePath('uploads/photo.jpg'), '/uploads/photo.jpg');
});

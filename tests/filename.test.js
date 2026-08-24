import test from 'node:test';
import assert from 'node:assert/strict';

import {
  inferAttachmentExtension,
  inferImageExtension,
  sanitizeAttachmentFilename,
  sanitizeDirName,
  sanitizeFilename,
  stripAttachmentSizeLabel,
  uniqueAttachmentName
} from '../lib/filename.js';

test('文件名移除跨平台非法字符和结尾点号', () => {
  assert.equal(sanitizeFilename('  需求:/\\*?"<>|  ... '), '需求');
});

test('空标题使用中文回退名称', () => {
  assert.equal(sanitizeFilename(' ... '), '语雀文档');
  assert.equal(sanitizeFilename('', '备用标题'), '备用标题');
});

test('Windows 保留名称添加安全前缀', () => {
  assert.equal(sanitizeFilename('CON'), '_CON');
  assert.equal(sanitizeFilename('lpt1.md'), '_lpt1.md');
});

test('文件名按 Unicode 字符限制为 120 个字符', () => {
  assert.equal(Array.from(sanitizeFilename('文'.repeat(130))).length, 120);
  assert.equal(
    Array.from(sanitizeFilename(`CON.${'文'.repeat(116)}`)).length,
    120
  );
});

test('Content-Type 优先决定图片扩展名', () => {
  assert.equal(
    inferImageExtension('image/jpeg; charset=binary', 'https://x.test/a.png'),
    '.jpg'
  );
  assert.equal(inferImageExtension('image/svg+xml', 'https://x.test/a'), '.svg');
});

test('缺少可用 Content-Type 时从 URL 推断扩展名', () => {
  assert.equal(
    inferImageExtension('', 'https://x.test/path/photo.WEBP?download=1'),
    '.webp'
  );
  assert.equal(inferImageExtension('application/octet-stream', 'bad url'), '.bin');
});

test('去掉附件显示名里的体积标注', () => {
  assert.equal(stripAttachmentSizeLabel('林智佳8月_199.jpg (376 kB)'), '林智佳8月_199.jpg');
  assert.equal(stripAttachmentSizeLabel('褚同-135.80.pdf（95 kB）'), '褚同-135.80.pdf');
  assert.equal(stripAttachmentSizeLabel('说明.docx'), '说明.docx');
});

test('附件文件名保留扩展名并去掉非法字符', () => {
  assert.equal(
    sanitizeAttachmentFilename('林智佳8月_199.jpg (376 kB)'),
    '林智佳8月_199.jpg'
  );
  assert.equal(sanitizeAttachmentFilename('发票:/?.pdf'), '发票.pdf');
});

test('Content-Type 优先决定附件扩展名', () => {
  assert.equal(
    inferAttachmentExtension('application/pdf', 'https://x.test/file', '发票'),
    '.pdf'
  );
  assert.equal(
    inferAttachmentExtension('', 'https://x.test/a.PNG?download=1', ''),
    '.png'
  );
});

test('重复附件名自动编号', () => {
  const used = new Set();
  assert.equal(uniqueAttachmentName('发票.pdf', used), '发票.pdf');
  assert.equal(uniqueAttachmentName('发票.pdf', used), '发票 (2).pdf');
});

test('目录名去掉路径分隔符，空值不回退成文档名', () => {
  assert.equal(sanitizeDirName('付款截图'), '付款截图');
  assert.equal(sanitizeDirName('invoice'), 'invoice');
  assert.equal(sanitizeDirName('a/b:c'), 'abc');
  assert.equal(sanitizeDirName('  ...  '), '');
  assert.equal(sanitizeDirName('con'), '_con');
});

test('不同目录下的同名附件互不影响编号', () => {
  const used = new Set();
  assert.equal(uniqueAttachmentName('付款截图/a.jpg', used), '付款截图/a.jpg');
  assert.equal(uniqueAttachmentName('invoice/a.jpg', used), 'invoice/a.jpg');
  assert.equal(
    uniqueAttachmentName('付款截图/a.jpg', used),
    '付款截图/a (2).jpg'
  );
});

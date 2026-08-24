import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractRemoteAttachmentUrls,
  extractRemoteAttachments,
  extractRemoteImageUrls,
  rewriteRemoteAttachmentUrls,
  rewriteRemoteImageUrls
} from '../lib/markdown.js';

test('按首次出现顺序提取并去重远程图片', () => {
  const source = [
    '![a](https://img.test/a.png)',
    '<img alt="b" src="https://img.test/b.jpg">',
    '![again](https://img.test/a.png)'
  ].join('\n');

  assert.deepEqual(extractRemoteImageUrls(source), [
    'https://img.test/a.png',
    'https://img.test/b.jpg'
  ]);
});

test('识别带尖括号和标题的 Markdown 图片', () => {
  assert.deepEqual(
    extractRemoteImageUrls('![架构图](<https://img.test/a path.png> "说明")'),
    ['https://img.test/a path.png']
  );
});

test('识别单引号和双引号 HTML 图片', () => {
  const source = [
    "<img src='https://img.test/a.png' loading='lazy'>",
    '<IMG SRC="http://img.test/b.gif">'
  ].join('\n');

  assert.deepEqual(extractRemoteImageUrls(source), [
    'https://img.test/a.png',
    'http://img.test/b.gif'
  ]);
});

test('忽略普通链接、相对路径和 data URL', () => {
  const source = [
    '[图片](https://img.test/not-an-image.png)',
    '![relative](./local.png)',
    '![inline](data:image/png;base64,AAAA)'
  ].join('\n');

  assert.deepEqual(extractRemoteImageUrls(source), []);
});

test('只改写映射中成功下载的图片并保留原格式', () => {
  const source = [
    '![a](https://img.test/a.png "标题")',
    '![b](<https://img.test/b path.jpg>)',
    '<img class="preview" src="https://img.test/c.webp">'
  ].join('\n');
  const replacements = new Map([
    ['https://img.test/a.png', 'images/image-001.png'],
    ['https://img.test/c.webp', 'images/image-003.webp']
  ]);

  assert.equal(
    rewriteRemoteImageUrls(source, replacements),
    [
      '![a](images/image-001.png "标题")',
      '![b](<https://img.test/b path.jpg>)',
      '<img class="preview" src="images/image-003.webp">'
    ].join('\n')
  );
});

test('提取语雀附件链接并保留显示文件名', () => {
  const source = [
    '[褚同-135.80.jpg (290 kB)](https://www.yuque.com/attachments/yuque/0/2026/jpeg/1/a.jpg)',
    '[褚同-135.80.pdf](https://zhyk.yuque.com/attachments/yuque/0/2026/pdf/1/a.pdf)',
    '<a href="https://cdn.nlark.com/yuque/0/2026/pdf/1/b.pdf">林智佳8月_199.pdf</a>',
    '![不是附件](https://cdn.nlark.com/yuque/0/2026/jpeg/1/inline.jpg)',
    '[相关文档](https://zhyk.yuque.com/udp6ee/dgp3vg/ke4k99wza3rtgzgm)',
    '[相对路径](./local.pdf)'
  ].join('\n');

  assert.deepEqual(extractRemoteAttachmentUrls(source), [
    'https://www.yuque.com/attachments/yuque/0/2026/jpeg/1/a.jpg',
    'https://zhyk.yuque.com/attachments/yuque/0/2026/pdf/1/a.pdf',
    'https://cdn.nlark.com/yuque/0/2026/pdf/1/b.pdf'
  ]);
  assert.deepEqual(
    extractRemoteAttachments(source).map(({ text }) => text),
    ['褚同-135.80.jpg (290 kB)', '褚同-135.80.pdf', '林智佳8月_199.pdf']
  );
});

test('识别语雀 #card=file 图片语法中的附件', () => {
  const source = [
    '![](https://cdn.nlark.com/yuque/0/2026/jpeg/1/a.jpeg#card=file&name=林智佳8月_199.jpg&size=385024)',
    '![](https://cdn.nlark.com/yuque/0/2026/pdf/1/b.pdf#card=file&name=林智佳8月_199.pdf&size=60416)',
    '![普通图](https://cdn.nlark.com/yuque/0/2026/jpeg/1/inline.jpg)'
  ].join('\n');

  assert.deepEqual(extractRemoteImageUrls(source), [
    'https://cdn.nlark.com/yuque/0/2026/jpeg/1/inline.jpg'
  ]);
  assert.deepEqual(
    extractRemoteAttachments(source).map(({ text, url }) => [text, url]),
    [
      [
        '林智佳8月_199.jpg',
        'https://cdn.nlark.com/yuque/0/2026/jpeg/1/a.jpeg#card=file&name=林智佳8月_199.jpg&size=385024'
      ],
      [
        '林智佳8月_199.pdf',
        'https://cdn.nlark.com/yuque/0/2026/pdf/1/b.pdf#card=file&name=林智佳8月_199.pdf&size=60416'
      ]
    ]
  );
});

test('识别语雀 lake file 卡片并把卡片改写成本地链接', () => {
  const value = `data:${encodeURIComponent(
    JSON.stringify({
      src: '//cdn.nlark.com/yuque/0/2026/pdf/1/a.pdf',
      name: '褚同-135.80.pdf',
      size: 97280
    })
  )}`;
  const source = `<card type="inline" name="file" value="${value}"></card>`;

  assert.deepEqual(extractRemoteAttachments(source), [
    {
      url: 'https://cdn.nlark.com/yuque/0/2026/pdf/1/a.pdf',
      text: '褚同-135.80.pdf'
    }
  ]);
  assert.equal(
    rewriteRemoteAttachmentUrls(
      source,
      new Map([['https://cdn.nlark.com/yuque/0/2026/pdf/1/a.pdf', 'attachments/褚同-135.80.pdf']])
    ),
    '[褚同-135.80.pdf](attachments/褚同-135.80.pdf)'
  );
});

test('兼容 type=file 的 lake 卡片', () => {
  const value = encodeURIComponent(
    JSON.stringify({
      src: 'https://cdn.nlark.com/yuque/0/2026/pdf/1/a.pdf',
      name: '褚同-135.80.pdf'
    })
  );
  const source = `<card type="file" name="褚同-135.80.pdf" value="${value}"></card>`;

  assert.deepEqual(extractRemoteAttachments(source), [
    {
      url: 'https://cdn.nlark.com/yuque/0/2026/pdf/1/a.pdf',
      text: '褚同-135.80.pdf'
    }
  ]);
});

test('链接文字带体积标注时仍能识别附件', () => {
  assert.deepEqual(
    extractRemoteAttachmentUrls(
      '[林智佳8月_199.jpg (376 kB)](https://www.yuque.com/r/attach?id=99)'
    ),
    ['https://www.yuque.com/r/attach?id=99']
  );
});

test('带扩展名的普通文件链接也会当作附件', () => {
  assert.deepEqual(
    extractRemoteAttachmentUrls(
      '[报告](https://files.example.com/invoice.pdf)\n[说明](https://example.com/about)'
    ),
    ['https://files.example.com/invoice.pdf']
  );
});

test('只改写映射中成功下载的附件并保留原格式', () => {
  const source = [
    '[发票.pdf](https://www.yuque.com/attachments/yuque/0/a.pdf "发票")',
    '[截图.jpg](<https://cdn.nlark.com/yuque/0/b path.jpg>)',
    '<a class="file" href="https://cdn.nlark.com/yuque/0/c.pdf">c.pdf</a>'
  ].join('\n');
  const replacements = new Map([
    [
      'https://www.yuque.com/attachments/yuque/0/a.pdf',
      'attachments/发票.pdf'
    ],
    ['https://cdn.nlark.com/yuque/0/c.pdf', 'attachments/c.pdf']
  ]);

  assert.equal(
    rewriteRemoteAttachmentUrls(source, replacements),
    [
      '[发票.pdf](attachments/发票.pdf "发票")',
      '[截图.jpg](<https://cdn.nlark.com/yuque/0/b path.jpg>)',
      '<a class="file" href="attachments/c.pdf">c.pdf</a>'
    ].join('\n')
  );
});

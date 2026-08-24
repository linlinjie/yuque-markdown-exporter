import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractRemoteAttachmentUrls,
  extractRemoteAttachments,
  extractRemoteImageUrls,
  mapAttachmentTableColumns,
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

test('含空格或括号的本地附件路径用尖括号包起来以免拆断链接', () => {
  assert.equal(
    rewriteRemoteAttachmentUrls(
      '[invoice.pdf](https://www.yuque.com/attachments/yuque/0/a.pdf)',
      new Map([
        [
          'https://www.yuque.com/attachments/yuque/0/a.pdf',
          'attachments/invoice/invoice (2).pdf'
        ]
      ])
    ),
    '[invoice.pdf](<attachments/invoice/invoice (2).pdf>)'
  );
});

test('Markdown 表格单元格里的附件映射到列名', () => {
  const source = [
    '[说明.docx](https://www.yuque.com/attachments/yuque/0/note.docx)',
    '',
    '| 姓名 | 付款截图 | invoice |',
    '| --- | --- | --- |',
    '| 杜鑫 | [杜鑫-199.jpg](https://www.yuque.com/attachments/yuque/0/a.jpg) | [杜鑫.pdf](https://www.yuque.com/attachments/yuque/0/a.pdf) |',
    '| 林智佳 | [林智佳8月_199.jpg](https://www.yuque.com/attachments/yuque/0/b.jpg) | |'
  ].join('\n');

  assert.deepEqual(
    Object.fromEntries(mapAttachmentTableColumns(source)),
    {
      'https://www.yuque.com/attachments/yuque/0/a.jpg': '付款截图',
      'https://www.yuque.com/attachments/yuque/0/a.pdf': 'invoice',
      'https://www.yuque.com/attachments/yuque/0/b.jpg': '付款截图'
    }
  );
});

test('HTML 表格单元格里的附件也映射到列名', () => {
  const html = `
<table>
  <tr><th>付款截图</th><th>invoice</th></tr>
  <tr>
    <td><a href="https://www.yuque.com/attachments/yuque/0/a.jpg">杜鑫-199.jpg</a></td>
    <td><a href="https://www.yuque.com/attachments/yuque/0/a.pdf">invoice.pdf</a></td>
  </tr>
</table>
[说明.docx](https://www.yuque.com/attachments/yuque/0/note.docx)
`;

  assert.deepEqual(
    Object.fromEntries(mapAttachmentTableColumns('', html)),
    {
      'https://www.yuque.com/attachments/yuque/0/a.jpg': '付款截图',
      'https://www.yuque.com/attachments/yuque/0/a.pdf': 'invoice'
    }
  );
});

test('Markdown 表格单元格里的图片也映射到列名', () => {
  const source = [
    '![封面](https://cdn.nlark.com/yuque/0/cover.png)',
    '',
    '| 付款截图 | 备注 |',
    '| --- | --- |',
    '| ![杜鑫-199.jpg](https://cdn.nlark.com/yuque/0/a.jpg) | 文字 |'
  ].join('\n');

  const columns = mapAttachmentTableColumns(source);
  assert.equal(columns.get('https://cdn.nlark.com/yuque/0/a.jpg'), '付款截图');
  assert.equal(columns.has('https://cdn.nlark.com/yuque/0/cover.png'), false);
});

test('HTML 表格单元格里的图片也映射到列名', () => {
  const html = `
<table>
  <tr><th>付款截图</th><th>备注</th></tr>
  <tr>
    <td><img src="https://cdn.nlark.com/yuque/0/a.jpg" alt="杜鑫-199.jpg"></td>
    <td>文字</td>
  </tr>
</table>
![封面](https://cdn.nlark.com/yuque/0/cover.png)
`;

  const columns = mapAttachmentTableColumns('', html);
  assert.equal(columns.get('https://cdn.nlark.com/yuque/0/a.jpg'), '付款截图');
  assert.equal(columns.has('https://cdn.nlark.com/yuque/0/cover.png'), false);
});

test('代码块里的表格不会参与列名映射', () => {
  const source = [
    '```',
    '| 付款截图 |',
    '| --- |',
    '| [杜鑫-199.jpg](https://www.yuque.com/attachments/yuque/0/a.jpg) |',
    '```',
    '[杜鑫-199.jpg](https://www.yuque.com/attachments/yuque/0/a.jpg)'
  ].join('\n');

  assert.deepEqual(Object.fromEntries(mapAttachmentTableColumns(source)), {});
});

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  collectImageOrigins,
  ExportError,
  fetchMarkdownText,
  fetchYuqueDocJson,
  describeLocalization,
  localizeImages,
  rewriteAttachmentLabels
} from '../lib/exporter.js';

function response(body, options = {}) {
  return new Response(body, {
    status: options.status ?? 200,
    headers: options.headers ?? { 'content-type': 'text/plain; charset=utf-8' }
  });
}

test('读取非空 Markdown 并携带登录态', async () => {
  let receivedOptions;
  const fetchImpl = async (_url, options) => {
    receivedOptions = options;
    return response('# 标题');
  };

  assert.equal(
    await fetchMarkdownText(fetchImpl, 'https://team.yuque.com/a/b/c/markdown'),
    '# 标题'
  );
  assert.deepEqual(receivedOptions, {
    credentials: 'include',
    cache: 'no-store'
  });
});

test('HTTP 非成功响应返回稳定错误码', async () => {
  await assert.rejects(
    fetchMarkdownText(async () => response('Forbidden', { status: 403 }), 'https://team.yuque.com/doc'),
    (error) => error instanceof ExportError && error.code === 'HTTP_ERROR'
  );
});

test('HTTP 错误保留状态码供结构化页面回退判断', async () => {
  await assert.rejects(
    fetchMarkdownText(
      async () => response('Not Found', { status: 404 }),
      'https://team.yuque.com/a/b/c/markdown'
    ),
    (error) =>
      error instanceof ExportError &&
      error.code === 'HTTP_ERROR' &&
      error.status === 404
  );
});

test('HTML 响应被识别为登录态失效', async () => {
  await assert.rejects(
    fetchMarkdownText(
      async () =>
        response('<!doctype html><title>登录</title>', {
          headers: { 'content-type': 'text/html; charset=utf-8' }
        }),
      'https://team.yuque.com/doc'
    ),
    (error) => error instanceof ExportError && error.code === 'AUTH_REQUIRED'
  );
});

test('重定向到登录地址时即使响应类型异常也要求重新登录', async () => {
  const redirected = response('redirected');
  Object.defineProperty(redirected, 'url', {
    value: 'https://team.yuque.com/login?redirect=%2Fdoc'
  });

  await assert.rejects(
    fetchMarkdownText(async () => redirected, 'https://team.yuque.com/doc'),
    (error) => error instanceof ExportError && error.code === 'AUTH_REQUIRED'
  );
});

test('空白 Markdown 返回空内容错误', async () => {
  await assert.rejects(
    fetchMarkdownText(async () => response('  \n'), 'https://team.yuque.com/doc'),
    (error) => error instanceof ExportError && error.code === 'EMPTY_MARKDOWN'
  );
});

test('网络异常被包装为网络错误', async () => {
  await assert.rejects(
    fetchMarkdownText(
      async () => {
        throw new TypeError('Failed to fetch');
      },
      'https://team.yuque.com/doc'
    ),
    (error) =>
      error instanceof ExportError &&
      error.code === 'NETWORK_ERROR' &&
      error.cause?.message === 'Failed to fetch'
  );
});

test('图片来源按首次出现顺序去重并区分协议', () => {
  assert.deepEqual(
    collectImageOrigins([
      'https://cdn.test/a.png',
      'https://cdn.test/b.png',
      'http://cdn.test/c.png',
      'not a url'
    ]),
    ['https://cdn.test/*', 'http://cdn.test/*']
  );
});

test('图片本地化保留失败链接并复用重复图片', async () => {
  const source = [
    '![first](https://img.test/a.png)',
    '<img src="https://img.test/b.jpg">',
    '![again](https://img.test/a.png)'
  ].join('\n');
  const requested = [];
  const fetchImpl = async (url) => {
    requested.push(url);
    if (url.endsWith('/a.png')) {
      return response(new Uint8Array([137, 80, 78, 71]), {
        headers: { 'content-type': 'image/png' }
      });
    }
    throw new TypeError('blocked');
  };

  const result = await localizeImages(source, fetchImpl);

  assert.equal(
    result.markdown,
    [
      '![first](images/image-001.png)',
      '<img src="https://img.test/b.jpg">',
      '![again](images/image-001.png)'
    ].join('\n')
  );
  assert.deepEqual(result.images, [
    {
      name: 'images/image-001.png',
      data: new Uint8Array([137, 80, 78, 71])
    }
  ]);
  assert.equal(result.succeeded, 1);
  assert.deepEqual(result.failed, [
    { url: 'https://img.test/b.jpg', message: 'blocked' }
  ]);
  assert.deepEqual(requested, [
    'https://img.test/a.png',
    'https://img.test/b.jpg'
  ]);
});

test('图片输出顺序不受网络完成顺序影响', async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith('/first.gif')) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return response(new Uint8Array([url.endsWith('/first.gif') ? 1 : 2]), {
      headers: { 'content-type': 'image/gif' }
    });
  };

  const result = await localizeImages(
    '![1](https://img.test/first.gif)\n![2](https://img.test/second.gif)',
    fetchImpl
  );

  assert.deepEqual(
    result.images.map(({ name, data }) => [name, [...data]]),
    [
      ['images/image-001.gif', [1]],
      ['images/image-002.gif', [2]]
    ]
  );
});

test('附件和图片一起本地化并保留原始文件名', async () => {
  const source = [
    '![图](https://img.test/a.png)',
    '[褚同-135.80.pdf](https://www.yuque.com/attachments/yuque/0/2026/pdf/1/a.pdf)',
    '[林智佳8月_199.jpg (376 kB)](https://cdn.nlark.com/yuque/0/2026/jpeg/1/b.jpg)'
  ].join('\n');
  const fetchImpl = async (url) => {
    if (url.endsWith('/a.png')) {
      return response(new Uint8Array([1]), {
        headers: { 'content-type': 'image/png' }
      });
    }
    if (url.endsWith('.pdf')) {
      return response(new Uint8Array([2]), {
        headers: { 'content-type': 'application/pdf' }
      });
    }
    return response(new Uint8Array([3]), {
      headers: { 'content-type': 'image/jpeg' }
    });
  };

  const result = await localizeImages(source, fetchImpl);

  assert.equal(
    result.markdown,
    [
      '![图](images/image-001.png)',
      '[褚同-135.80.pdf](attachments/褚同-135.80.pdf)',
      '[林智佳8月_199.jpg (376 kB)](attachments/林智佳8月_199.jpg)'
    ].join('\n')
  );
  assert.deepEqual(
    result.files.map(({ name, data }) => [name, [...data]]),
    [
      ['images/image-001.png', [1]],
      ['attachments/褚同-135.80.pdf', [2]],
      ['attachments/林智佳8月_199.jpg', [3]]
    ]
  );
  assert.equal(result.imageSucceeded, 1);
  assert.equal(result.attachmentSucceeded, 2);
  assert.deepEqual(describeLocalization(result), {
    kind: 'success',
    message: '已导出 ZIP：1 张图片、2 个附件已保存到本地'
  });
});

test('语雀 file 卡片会下载到 attachments 并改写 Markdown', async () => {
  const source = [
    '| 付款截图 | invoice |',
    '| --- | --- |',
    '| 林智佳8月_199.jpg (376 kB) | ![](https://cdn.nlark.com/yuque/0/2026/pdf/1/b.pdf#card=file&name=林智佳8月_199.pdf&size=60416) |'
  ].join('\n');
  const lake = `<card type="inline" name="file" value="data:${encodeURIComponent(
    JSON.stringify({
      src: '//cdn.nlark.com/yuque/0/2026/jpeg/1/a.jpg',
      name: '林智佳8月_199.jpg',
      size: 385024
    })
  )}"></card>`;
  const fetchImpl = async (url) => {
    if (url.includes('/a.jpg')) {
      return response(new Uint8Array([9]), {
        headers: { 'content-type': 'image/jpeg' }
      });
    }
    return response(new Uint8Array([8]), {
      headers: { 'content-type': 'application/pdf' }
    });
  };

  const result = await localizeImages(source, fetchImpl, { extraHtml: lake });

  assert.match(result.markdown, /\[林智佳8月_199\.jpg\]\(attachments\/林智佳8月_199\.jpg\)/);
  assert.match(
    result.markdown,
    /\[林智佳8月_199\.pdf\]\(attachments\/invoice\/林智佳8月_199\.pdf\)/
  );
  assert.deepEqual(
    result.attachments.map(({ name }) => name),
    [
      'attachments/invoice/林智佳8月_199.pdf',
      'attachments/林智佳8月_199.jpg'
    ]
  );
});

test('表格附件按列名分目录，表格外附件仍放 attachments 根目录', async () => {
  const source = [
    '[会议纪要.docx](https://www.yuque.com/attachments/yuque/0/note.docx)',
    '',
    '| 付款截图 | invoice |',
    '| --- | --- |',
    '| [杜鑫-199.jpg](https://www.yuque.com/attachments/yuque/0/a.jpg) | [杜鑫.pdf](https://www.yuque.com/attachments/yuque/0/a.pdf) |',
    '| [林智佳8月_199.jpg](https://www.yuque.com/attachments/yuque/0/b.jpg) | |'
  ].join('\n');
  const fetchImpl = async (url) => {
    const kind = url.endsWith('.pdf')
      ? 'application/pdf'
      : url.endsWith('.docx')
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'image/jpeg';
    return response(new Uint8Array([1]), { headers: { 'content-type': kind } });
  };

  const result = await localizeImages(source, fetchImpl);

  assert.deepEqual(
    result.attachments.map(({ name }) => name),
    [
      'attachments/会议纪要.docx',
      'attachments/付款截图/杜鑫-199.jpg',
      'attachments/invoice/杜鑫.pdf',
      'attachments/付款截图/林智佳8月_199.jpg'
    ]
  );
  assert.match(result.markdown, /\]\(attachments\/会议纪要\.docx\)/);
  assert.match(result.markdown, /\]\(attachments\/付款截图\/杜鑫-199\.jpg\)/);
  assert.match(result.markdown, /\]\(attachments\/invoice\/杜鑫\.pdf\)/);
});

test('表格图片按列名分目录，表格外图片仍放 images 根目录', async () => {
  const source = [
    '![封面](https://img.test/cover.png)',
    '',
    '| 付款截图 | invoice |',
    '| --- | --- |',
    '| ![杜鑫-199.jpg](https://img.test/a.jpg) | ![发票](https://img.test/b.png) |'
  ].join('\n');
  const fetchImpl = async (url) => {
    const kind = url.endsWith('.png') ? 'image/png' : 'image/jpeg';
    return response(new Uint8Array([1]), { headers: { 'content-type': kind } });
  };

  const result = await localizeImages(source, fetchImpl);

  assert.deepEqual(
    result.images.map(({ name }) => name),
    [
      'images/image-001.png',
      'images/付款截图/image-001.jpg',
      'images/invoice/image-001.png'
    ]
  );
  assert.equal(
    result.markdown,
    [
      '![封面](images/image-001.png)',
      '',
      '| 付款截图 | invoice |',
      '| --- | --- |',
      '| ![杜鑫-199.jpg](images/付款截图/image-001.jpg) | ![发票](images/invoice/image-001.png) |'
    ].join('\n')
  );
});

test('同名附件编号后 Markdown 链接仍可被预览识别', async () => {
  const source = [
    '| invoice |',
    '| --- |',
    '| [invoice.pdf](https://www.yuque.com/attachments/yuque/0/a.pdf) |',
    '| [invoice.pdf](https://www.yuque.com/attachments/yuque/0/b.pdf) |'
  ].join('\n');
  const fetchImpl = async () =>
    response(new Uint8Array([1]), { headers: { 'content-type': 'application/pdf' } });

  const result = await localizeImages(source, fetchImpl);

  assert.deepEqual(
    result.attachments.map(({ name }) => name),
    ['attachments/invoice/invoice.pdf', 'attachments/invoice/invoice (2).pdf']
  );
  assert.equal(
    result.markdown,
    [
      '| invoice |',
      '| --- |',
      '| [invoice.pdf](attachments/invoice/invoice.pdf) |',
      '| [invoice.pdf](<attachments/invoice/invoice (2).pdf>) |'
    ].join('\n')
  );
});

test('已改写的附件链接不会被文件名再次包裹', () => {
  assert.equal(
    rewriteAttachmentLabels(
      '[褚同-135.80.pdf](attachments/褚同-135.80.pdf)\n林智佳8月_199.jpg (376 kB)',
      [
        { text: '褚同-135.80.pdf', name: 'attachments/褚同-135.80.pdf' },
        { text: '林智佳8月_199.jpg', name: 'attachments/林智佳8月_199.jpg' }
      ]
    ),
    [
      '[褚同-135.80.pdf](attachments/褚同-135.80.pdf)',
      '[林智佳8月_199.jpg](attachments/林智佳8月_199.jpg)'
    ].join('\n')
  );
});

test('标签改写时带括号的路径也会包进尖括号', () => {
  assert.equal(
    rewriteAttachmentLabels('invoice (1).pdf (95 kB)', [
      { text: 'invoice (1).pdf', name: 'attachments/invoice/invoice (1).pdf' }
    ]),
    '[invoice (1).pdf](<attachments/invoice/invoice (1).pdf>)'
  );
});

test('读取语雀文档 JSON 并解开 data 包装', async () => {
  let received;
  const fetchImpl = async (url, options) => {
    received = { url, options };
    return response(
      JSON.stringify({
        data: {
          type: 'Sheet',
          format: 'lakesheet',
          title: '需求跟踪表',
          body_sheet: '{}'
        }
      }),
      { headers: { 'content-type': 'application/json' } }
    );
  };

  const doc = await fetchYuqueDocJson(
    fetchImpl,
    'https://zhyk.yuque.com/api/v2/repos/oa6mm8/layc61/docs/ce8pdoqneh90ybu1'
  );

  assert.equal(doc.type, 'Sheet');
  assert.equal(received.options.credentials, 'include');
  assert.equal(received.options.headers.Accept, 'application/json');
});

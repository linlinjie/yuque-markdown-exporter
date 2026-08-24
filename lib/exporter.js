import {
  inferAttachmentExtension,
  inferImageExtension,
  sanitizeAttachmentFilename,
  sanitizeDirName,
  uniqueAttachmentName
} from './filename.js';
import {
  extractRemoteAttachments,
  extractRemoteImageUrls,
  mapAttachmentTableColumns,
  markdownDestination,
  rewriteRemoteAttachmentUrls,
  rewriteRemoteImageUrls
} from './markdown.js';

export class ExportError extends Error {
  constructor(code, message, options = {}) {
    super(
      message,
      options.cause === undefined ? undefined : { cause: options.cause }
    );
    this.name = 'ExportError';
    this.code = code;
    this.status = options.status;
  }
}

export async function fetchMarkdownText(fetchImpl, markdownUrl) {
  let response;

  try {
    response = await fetchImpl(markdownUrl, {
      credentials: 'include',
      cache: 'no-store'
    });
  } catch (cause) {
    throw new ExportError('NETWORK_ERROR', '无法连接语雀，请检查网络后重试', {
      cause
    });
  }

  if (!response.ok) {
    throw new ExportError(
      'HTTP_ERROR',
      `语雀返回 HTTP ${response.status}，请确认登录状态和文档权限`,
      { status: response.status }
    );
  }

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  const redirectedToLogin = /(?:^|\/)(?:login|signin)(?:\/|$)/i.test(
    response.url ? new URL(response.url).pathname : ''
  );
  if (contentType.includes('text/html') || redirectedToLogin) {
    throw new ExportError('AUTH_REQUIRED', '读取到登录页面，请重新登录语雀');
  }

  const markdown = await response.text();
  if (!markdown.trim()) {
    throw new ExportError('EMPTY_MARKDOWN', 'Markdown 内容为空');
  }

  return markdown;
}

export async function fetchYuqueDocJson(fetchImpl, docApiUrl) {
  let response;

  try {
    response = await fetchImpl(docApiUrl, {
      credentials: 'include',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      }
    });
  } catch (cause) {
    throw new ExportError('NETWORK_ERROR', '无法连接语雀，请检查网络后重试', {
      cause
    });
  }

  if (!response.ok) {
    throw new ExportError(
      'HTTP_ERROR',
      `语雀返回 HTTP ${response.status}，请确认登录状态和文档权限`,
      { status: response.status }
    );
  }

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  const redirectedToLogin = /(?:^|\/)(?:login|signin)(?:\/|$)/i.test(
    response.url ? new URL(response.url).pathname : ''
  );
  if (contentType.includes('text/html') || redirectedToLogin) {
    throw new ExportError('AUTH_REQUIRED', '读取到登录页面，请重新登录语雀');
  }

  let json;
  try {
    json = await response.json();
  } catch (cause) {
    throw new ExportError('EMPTY_MARKDOWN', '未读取到语雀文档数据', { cause });
  }

  const data = json?.data && typeof json.data === 'object' ? json.data : json;
  if (!data || typeof data !== 'object') {
    throw new ExportError('EMPTY_MARKDOWN', '未读取到语雀文档数据');
  }
  return data;
}

export function collectImageOrigins(urls) {
  const origins = [];
  const seen = new Set();

  for (const rawUrl of urls) {
    try {
      const url = new URL(rawUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        continue;
      }

      const pattern = `${url.origin}/*`;
      if (!seen.has(pattern)) {
        seen.add(pattern);
        origins.push(pattern);
      }
    } catch {
      // Invalid image URLs are not permission candidates.
    }
  }

  return origins;
}

function errorMessage(reason) {
  return reason instanceof Error ? reason.message : String(reason);
}

async function downloadRemoteFile(fetchImpl, url) {
  const response = await fetchImpl(url, {
    credentials: 'include',
    cache: 'no-store'
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return {
    contentType: response.headers.get('content-type'),
    data: new Uint8Array(await response.arrayBuffer())
  };
}

export function describeLocalization(result) {
  const failed = result.failed.length;
  const hasAttachments =
    result.attachmentSucceeded > 0 ||
    result.failed.some((item) => item.kind === 'attachment');

  if (!hasAttachments) {
    if (failed > 0) {
      return {
        kind: 'warning',
        message: `已导出 ZIP：${result.imageSucceeded} 张图片成功，${failed} 张失败并保留原地址`
      };
    }
    return {
      kind: 'success',
      message: `已导出 ZIP：${result.imageSucceeded} 张图片已保存到本地`
    };
  }

  const parts = [];
  if (result.imageSucceeded > 0) {
    parts.push(`${result.imageSucceeded} 张图片`);
  }
  if (result.attachmentSucceeded > 0) {
    parts.push(`${result.attachmentSucceeded} 个附件`);
  }
  const successText = parts.join('、') || '0 个文件';
  if (failed > 0) {
    const imageFailed = result.failed.filter(
      (item) => item.kind !== 'attachment'
    ).length;
    const attachmentFailed = failed - imageFailed;
    const failParts = [];
    if (imageFailed > 0) {
      failParts.push(`${imageFailed} 张图片`);
    }
    if (attachmentFailed > 0) {
      failParts.push(`${attachmentFailed} 个附件`);
    }
    return {
      kind: 'warning',
      message: `已导出 ZIP：${successText}成功，${failParts.join('、') || `${failed} 个`}失败并保留原地址`
    };
  }
  return {
    kind: 'success',
    message: `已导出 ZIP：${successText}已保存到本地`
  };
}

export function rewriteAttachmentLabels(markdown, items) {
  let next = String(markdown ?? '');
  for (const { text, name } of items) {
    const label = String(text ?? '').trim();
    if (!label || !name) {
      continue;
    }
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(
      `${escaped}(?:\\s*[（(]\\s*\\d+(?:\\.\\d+)?\\s*[kKmMgGtT]?[bB]\\s*[）)])?`,
      'g'
    );
    next = next.replace(pattern, (match, offset, source) => {
      const before = source.slice(0, offset);
      const after = source.slice(offset + match.length);
      if (/\[$/.test(before) || /^\]\(/.test(after)) {
        return match;
      }
      if (/\]\([^)\r\n]*$/.test(before) || /\/$/.test(before)) {
        return match;
      }
      return `[${label}](${markdownDestination(name)})`;
    });
  }
  return next;
}

export async function localizeImages(
  markdown,
  fetchImpl,
  { extraHtml = '', baseUrl } = {}
) {
  const imageUrls = extractRemoteImageUrls(markdown);
  const attachments = extractRemoteAttachments(markdown, extraHtml, baseUrl).filter(
    ({ url }) => !imageUrls.includes(url)
  );
  const usedAttachmentNames = new Set();
  const columns = mapAttachmentTableColumns(markdown, extraHtml, baseUrl);
  const plannedAttachments = attachments.map(({ url, text }) => {
    const hintName = sanitizeAttachmentFilename(text || '附件', '附件');
    const extension = inferAttachmentExtension('', url, hintName);
    const withExt = /\.[A-Za-z0-9]{1,8}$/.test(hintName)
      ? hintName
      : `${hintName}${extension}`;
    const dir = sanitizeDirName(columns.get(url) ?? '');
    const relative = dir ? `${dir}/${withExt}` : withExt;
    return {
      url,
      text,
      name: `attachments/${uniqueAttachmentName(relative, usedAttachmentNames)}`
    };
  });

  const imageCounters = new Map();
  const plannedImages = imageUrls.map((url) => {
    const dir = sanitizeDirName(columns.get(url) ?? '');
    const key = dir || '';
    const next = (imageCounters.get(key) ?? 0) + 1;
    imageCounters.set(key, next);
    return {
      url,
      dir,
      number: String(next).padStart(3, '0')
    };
  });

  const imageJobs = plannedImages.map(async ({ url, dir, number }) => {
    const file = await downloadRemoteFile(fetchImpl, url);
    const extension = inferImageExtension(file.contentType, url);
    const relative = dir
      ? `${dir}/image-${number}${extension}`
      : `image-${number}${extension}`;
    return {
      kind: 'image',
      url,
      name: `images/${relative}`,
      data: file.data
    };
  });

  const attachmentJobs = plannedAttachments.map(async ({ url, name, text }) => {
    const file = await downloadRemoteFile(fetchImpl, url);
    return {
      kind: 'attachment',
      url,
      name,
      text,
      data: file.data
    };
  });

  const settled = await Promise.allSettled([...imageJobs, ...attachmentJobs]);
  const imageReplacements = new Map();
  const attachmentReplacements = new Map();
  const images = [];
  const attachmentFiles = [];
  const failed = [];
  const jobs = [
    ...imageUrls.map((url) => ({ kind: 'image', url })),
    ...attachments.map(({ url }) => ({ kind: 'attachment', url }))
  ];

  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      const { kind, url, name, data } = result.value;
      if (kind === 'image') {
        imageReplacements.set(url, name);
        images.push({ name, data });
      } else {
        attachmentReplacements.set(url, name);
        attachmentFiles.push({ name, data, text: result.value.text });
      }
      return;
    }

    const failure = {
      url: jobs[index].url,
      message: errorMessage(result.reason)
    };
    if (jobs[index].kind === 'attachment') {
      failure.kind = 'attachment';
    }
    failed.push(failure);
  });

  const rewrittenImages = rewriteRemoteImageUrls(markdown, imageReplacements);
  const rewrittenAttachments = rewriteRemoteAttachmentUrls(
    rewrittenImages,
    attachmentReplacements
  );
  return {
    markdown: rewriteAttachmentLabels(rewrittenAttachments, attachmentFiles),
    images,
    attachments: attachmentFiles,
    files: [...images, ...attachmentFiles],
    succeeded: images.length + attachmentFiles.length,
    imageSucceeded: images.length,
    attachmentSucceeded: attachmentFiles.length,
    failed
  };
}

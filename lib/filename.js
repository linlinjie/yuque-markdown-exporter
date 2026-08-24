const MIME_EXTENSIONS = new Map([
  ['image/avif', '.avif'],
  ['image/bmp', '.bmp'],
  ['image/gif', '.gif'],
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/svg+xml', '.svg'],
  ['image/webp', '.webp'],
  ['image/x-icon', '.ico']
]);

const SAFE_IMAGE_EXTENSIONS = new Map([
  ['.avif', '.avif'],
  ['.bmp', '.bmp'],
  ['.gif', '.gif'],
  ['.ico', '.ico'],
  ['.jpeg', '.jpg'],
  ['.jpg', '.jpg'],
  ['.png', '.png'],
  ['.svg', '.svg'],
  ['.webp', '.webp']
]);

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function cleanFilename(value) {
  return String(value ?? '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .trim()
    .replace(/[. ]+$/g, '');
}

export function sanitizeFilename(title, fallback = '语雀文档') {
  let result = cleanFilename(title) || cleanFilename(fallback) || '语雀文档';

  result = Array.from(result).slice(0, 120).join('').replace(/[. ]+$/g, '');
  if (!result) {
    result = '语雀文档';
  }

  if (WINDOWS_RESERVED.test(result)) {
    result = `_${result}`;
  }

  return Array.from(result).slice(0, 120).join('');
}

export function sanitizeDirName(name) {
  let result = cleanFilename(name);
  result = Array.from(result).slice(0, 120).join('').replace(/[. ]+$/g, '');
  if (!result) {
    return '';
  }
  if (WINDOWS_RESERVED.test(result)) {
    result = `_${result}`;
  }
  return Array.from(result).slice(0, 120).join('');
}

const ATTACHMENT_MIME_EXTENSIONS = new Map([
  ...MIME_EXTENSIONS,
  ['application/pdf', '.pdf'],
  ['application/zip', '.zip'],
  ['application/x-zip-compressed', '.zip'],
  ['application/msword', '.doc'],
  [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.docx'
  ],
  ['application/vnd.ms-excel', '.xls'],
  [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.xlsx'
  ],
  ['application/vnd.ms-powerpoint', '.ppt'],
  [
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.pptx'
  ],
  ['text/csv', '.csv'],
  ['text/plain', '.txt'],
  ['audio/mpeg', '.mp3'],
  ['video/mp4', '.mp4']
]);

const SAFE_ATTACHMENT_EXTENSIONS = new Set([
  ...SAFE_IMAGE_EXTENSIONS.keys(),
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.zip',
  '.rar',
  '.7z',
  '.csv',
  '.txt',
  '.mp3',
  '.mp4',
  '.json',
  '.xml'
]);

function extensionOf(value) {
  const match = String(value ?? '').match(/(\.[A-Za-z0-9]{1,8})(?:$|[?#])/);
  return match?.[1].toLowerCase();
}

export function inferImageExtension(contentType, rawUrl) {
  const mime = String(contentType ?? '').split(';', 1)[0].trim().toLowerCase();
  if (MIME_EXTENSIONS.has(mime)) {
    return MIME_EXTENSIONS.get(mime);
  }

  try {
    const pathname = new URL(rawUrl).pathname;
    const match = pathname.match(/(\.[a-z0-9]+)$/i);
    const extension = match?.[1].toLowerCase();
    if (SAFE_IMAGE_EXTENSIONS.has(extension)) {
      return SAFE_IMAGE_EXTENSIONS.get(extension);
    }
  } catch {
    // The generic binary extension below is safe for malformed URLs.
  }

  return '.bin';
}

export function stripAttachmentSizeLabel(value) {
  return String(value ?? '')
    .replace(/\s*[（(]\s*\d+(?:\.\d+)?\s*[kKmMgGtT]?[bB]\s*[）)]\s*$/u, '')
    .trim();
}

export function inferAttachmentExtension(contentType, rawUrl, hintName = '') {
  const mime = String(contentType ?? '').split(';', 1)[0].trim().toLowerCase();
  if (ATTACHMENT_MIME_EXTENSIONS.has(mime)) {
    return ATTACHMENT_MIME_EXTENSIONS.get(mime);
  }

  try {
    const fromUrl = extensionOf(new URL(rawUrl).pathname);
    if (SAFE_ATTACHMENT_EXTENSIONS.has(fromUrl)) {
      return fromUrl;
    }
  } catch {
    // Fall through to the display name and generic extension.
  }

  const fromHint = extensionOf(stripAttachmentSizeLabel(hintName));
  if (SAFE_ATTACHMENT_EXTENSIONS.has(fromHint)) {
    return fromHint;
  }

  return '.bin';
}

export function sanitizeAttachmentFilename(rawName, fallback = '附件') {
  const stripped = stripAttachmentSizeLabel(rawName);
  const extension = extensionOf(stripped);
  if (!extension) {
    return sanitizeFilename(stripped, fallback);
  }

  const stem = stripped.slice(0, stripped.length - extension.length);
  return `${sanitizeFilename(stem, fallback)}${extension}`;
}

export function uniqueAttachmentName(name, usedNames) {
  const normalized = String(name ?? '');
  const key = normalized.toLowerCase();
  if (!usedNames.has(key)) {
    usedNames.add(key);
    return normalized;
  }

  const extension = extensionOf(normalized) ?? '';
  const stem = extension
    ? normalized.slice(0, normalized.length - extension.length)
    : normalized;
  let index = 2;
  let candidate = `${stem} (${index})${extension}`;
  while (usedNames.has(candidate.toLowerCase())) {
    index += 1;
    candidate = `${stem} (${index})${extension}`;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

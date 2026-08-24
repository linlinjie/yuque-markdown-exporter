import { stripAttachmentSizeLabel } from './filename.js';

const MARKDOWN_IMAGE =
  /(!\[[^\]\r\n]*\]\(\s*)(?:<([^>\r\n]+)>|(https?:\/\/[^\s)\r\n]+))((?:\s+(?:"[^"\r\n]*"|'[^'\r\n]*'|\([^\)\r\n]*\)))?\s*\))/gi;
const HTML_IMAGE = /(<img\b[^>]*?\bsrc\s*=\s*)(["'])(https?:\/\/[^"']+)\2/gi;
const MARKDOWN_LINK =
  /\[([^\]\r\n]*)\]\(\s*(?:<([^>\r\n]+)>|(https?:\/\/[^\s)\r\n]+))((?:\s+(?:"[^"\r\n]*"|'[^'\r\n]*'|\([^\)\r\n]*\)))?\s*\))/gi;
const HTML_ANCHOR =
  /<a\b[^>]*?\bhref\s*=\s*(["'])(https?:\/\/[^"']+)\1[^>]*>([\s\S]*?)<\/a>/gi;
const LAKE_CARD_TAG = /<card\b[^>]*>\s*(?:<\/card>)?/gi;

const ATTACHMENT_EXTENSIONS = new Set([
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
  '.xml',
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.bmp',
  '.svg',
  '.avif'
]);

function normalizeRemoteUrl(value, baseUrl) {
  const raw = String(value ?? '')
    .trim()
    .replace(/&amp;/g, '&');
  if (!raw) {
    return undefined;
  }
  try {
    const url = raw.startsWith('//')
      ? new URL(`https:${raw}`)
      : baseUrl
        ? new URL(raw, baseUrl)
        : new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return undefined;
    }
    return url.href;
  } catch {
    return undefined;
  }
}

function isRemoteImageUrl(value, baseUrl) {
  return Boolean(normalizeRemoteUrl(value, baseUrl));
}

export function markdownDestination(path) {
  const value = String(path ?? '');
  if (/[\s()<>]/.test(value)) {
    return `<${value.replace(/[<>]/g, '')}>`;
  }
  return value;
}

export function extractRemoteImageUrls(markdown) {
  const matches = [];

  for (const match of String(markdown ?? '').matchAll(MARKDOWN_IMAGE)) {
    const url = match[2] ?? match[3];
    if (isRemoteImageUrl(url) && !readFileCard(url)) {
      matches.push({ index: match.index, url });
    }
  }

  for (const match of String(markdown ?? '').matchAll(HTML_IMAGE)) {
    if (!readFileCard(match[3])) {
      matches.push({ index: match.index, url: match[3] });
    }
  }

  matches.sort((left, right) => left.index - right.index);
  return [...new Set(matches.map(({ url }) => url))];
}

export function rewriteRemoteImageUrls(markdown, replacements) {
  const nextUrl = (url) => replacements.get(url) ?? url;

  return String(markdown ?? '')
    .replace(
      MARKDOWN_IMAGE,
      (full, prefix, angleUrl, bareUrl, suffix) =>
        `${prefix}${markdownDestination(nextUrl(angleUrl ?? bareUrl))}${suffix}`
    )
    .replace(
      HTML_IMAGE,
      (full, prefix, quote, url) => `${prefix}${quote}${nextUrl(url)}${quote}`
    );
}

function extensionOf(value) {
  const match = String(value ?? '')
    .match(/(\.[A-Za-z0-9]{1,8})(?:$|[?#\s])/);
  return match?.[1].toLowerCase();
}

function decodeMaybeJson(value) {
  const candidates = [value];
  try {
    candidates.push(decodeURIComponent(String(value ?? '')));
  } catch {
    // Keep the raw value.
  }
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try base64 next.
    }
  }
  try {
    return JSON.parse(atob(String(value ?? '').replace(/^data:/, '')));
  } catch {
    return undefined;
  }
}

function fileCardFromObject(data, { assumeFile = false, baseUrl } = {}) {
  if (!data || typeof data !== 'object') {
    return undefined;
  }
  const type = String(data.type ?? data.card ?? '');
  const src = normalizeRemoteUrl(
    data.src || data.url || data.href || data.fileUrl,
    baseUrl
  );
  if (!src) {
    return undefined;
  }
  if (!assumeFile && type && type !== 'file') {
    return undefined;
  }
  return {
    url: src,
    text: stripAttachmentSizeLabel(
      data.name || data.fileName || data.filename || ''
    )
  };
}

function readFileCard(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const hash = parsed.hash.replace(/^#/, '').replace(/&amp;/g, '&');
    const params = new URLSearchParams(hash);
    if (params.get('card') === 'file') {
      const src = params.get('src') || `${parsed.origin}${parsed.pathname}${parsed.search}`;
      return {
        url: rawUrl,
        text: stripAttachmentSizeLabel(params.get('name') || '')
      };
    }
    const encoded = params.get('lake_card_v2');
    if (encoded) {
      const card = fileCardFromObject(decodeMaybeJson(encoded));
      if (card) {
        return { url: rawUrl, text: card.text };
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function cardAttribute(tag, name) {
  return tag.match(new RegExp(`\\b${name}=["']([^"']*)["']`, 'i'))?.[1];
}

function isFileCardTag(tag) {
  const name = cardAttribute(tag, 'name');
  const type = cardAttribute(tag, 'type');
  return /^file$/i.test(name) || /^file$/i.test(type);
}

function readFileCardTag(tag, baseUrl) {
  if (!isFileCardTag(tag)) {
    return undefined;
  }
  const name = cardAttribute(tag, 'name');
  const value = cardAttribute(tag, 'value');
  const decoded = decodeMaybeJson(String(value ?? '').replace(/^data:/, ''));
  const fromValue = fileCardFromObject(decoded, { assumeFile: true, baseUrl });
  if (!fromValue?.url) {
    return undefined;
  }
  const filenameHint = /^file$/i.test(name) ? '' : name;
  return {
    url: fromValue.url,
    text: stripAttachmentSizeLabel(fromValue.text || filenameHint || '')
  };
}

function htmlToText(value) {
  return String(value ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isYuqueHost(hostname) {
  return /(^|\.)yuque\.com$/i.test(hostname) || /(^|\.)nlark\.com$/i.test(hostname);
}

function isAttachmentUrl(url, text = '', baseUrl) {
  if (!isRemoteImageUrl(url, baseUrl)) {
    return false;
  }

  try {
    const parsed = new URL(url);
    const path = decodeURIComponent(parsed.pathname);
    if (/\/(?:attachments|r\/attach|api\/filetransfer)\b/i.test(`${path}${parsed.search}`)) {
      return true;
    }
    if (readFileCard(url)) {
      return true;
    }

    const extension =
      extensionOf(path) ||
      extensionOf(stripAttachmentSizeLabel(htmlToText(text)));
    if (!ATTACHMENT_EXTENSIONS.has(extension)) {
      return false;
    }

    return (
      isYuqueHost(parsed.hostname) ||
      Boolean(extensionOf(path)) ||
      Boolean(extensionOf(htmlToText(text)))
    );
  } catch {
    return false;
  }
}

function collectMarkdownLinks(markdown) {
  const matches = [];
  for (const match of String(markdown ?? '').matchAll(MARKDOWN_LINK)) {
    if (match.index > 0 && markdown[match.index - 1] === '!') {
      continue;
    }
    const url = match[2] ?? match[3];
    matches.push({
      index: match.index,
      url,
      text: match[1] ?? ''
    });
  }
  return matches;
}

function collectHtmlAnchors(markdown) {
  const matches = [];
  for (const match of String(markdown ?? '').matchAll(HTML_ANCHOR)) {
    matches.push({
      index: match.index,
      url: match[2],
      text: htmlToText(match[3])
    });
  }
  return matches;
}

function collectFileCardImages(markdown) {
  const matches = [];
  for (const match of String(markdown ?? '').matchAll(MARKDOWN_IMAGE)) {
    const url = match[2] ?? match[3];
    const card = readFileCard(url);
    if (card) {
      matches.push({
        index: match.index,
        url,
        text: card.text
      });
    }
  }
  for (const match of String(markdown ?? '').matchAll(HTML_IMAGE)) {
    const card = readFileCard(match[3]);
    if (card) {
      matches.push({
        index: match.index,
        url: match[3],
        text: card.text
      });
    }
  }
  return matches;
}

function collectLakeFileCards(markdown, baseUrl) {
  const matches = [];
  for (const match of String(markdown ?? '').matchAll(LAKE_CARD_TAG)) {
    const card = readFileCardTag(match[0], baseUrl);
    if (card) {
      matches.push({
        index: match.index,
        url: card.url,
        text: card.text
      });
    }
  }
  return matches;
}

export function extractRemoteAttachments(markdown, extraHtml = '', baseUrl) {
  const source = extraHtml
    ? `${String(markdown ?? '')}\n${String(extraHtml)}`
    : String(markdown ?? '');
  const matches = [
    ...collectMarkdownLinks(source),
    ...collectHtmlAnchors(source),
    ...collectFileCardImages(source),
    ...collectLakeFileCards(source, baseUrl)
  ]
    .filter(
      ({ url, text }) => isAttachmentUrl(url, text, baseUrl) || readFileCard(url)
    )
    .sort((left, right) => left.index - right.index);

  const seen = new Set();
  const attachments = [];
  for (const item of matches) {
    if (seen.has(item.url)) {
      continue;
    }
    seen.add(item.url);
    attachments.push({ url: item.url, text: item.text });
  }
  return attachments;
}

export function extractRemoteAttachmentUrls(markdown, extraHtml = '', baseUrl) {
  return extractRemoteAttachments(markdown, extraHtml, baseUrl).map(
    ({ url }) => url
  );
}

function stripFenceBlocks(markdown) {
  const lines = String(markdown ?? '').split('\n');
  const kept = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      kept.push('');
      continue;
    }
    kept.push(inFence ? '' : line);
  }
  return kept.join('\n');
}

function splitTableRow(line) {
  const raw = String(line ?? '');
  if (!raw.includes('|')) {
    return [];
  }
  const cells = [];
  let current = '';
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (char === '\\' && raw[index + 1] === '|') {
      current += '|';
      index += 1;
      continue;
    }
    if (char === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  if (cells.length > 0 && cells[0] === '') {
    cells.shift();
  }
  if (cells.length > 0 && cells[cells.length - 1] === '') {
    cells.pop();
  }
  return cells;
}

function isSeparatorRow(cells) {
  return (
    cells.length > 0 &&
    cells.every((cell) => /^:?-{3,}:?$/.test(cell))
  );
}

function headerName(cell) {
  return htmlToText(cell)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]+/g, '')
    .trim();
}

function parseMarkdownTables(markdown) {
  const lines = String(markdown ?? '').split('\n');
  const tables = [];
  let index = 0;
  while (index < lines.length - 1) {
    const headers = splitTableRow(lines[index]);
    const separator = splitTableRow(lines[index + 1]);
    if (headers.length === 0 || !isSeparatorRow(separator)) {
      index += 1;
      continue;
    }
    const rows = [];
    index += 2;
    while (index < lines.length) {
      if (!lines[index].includes('|')) {
        break;
      }
      const row = splitTableRow(lines[index]);
      if (row.length === 0 || isSeparatorRow(row)) {
        break;
      }
      rows.push(row);
      index += 1;
    }
    tables.push({ headers, rows });
  }
  return tables;
}

function parseHtmlTables(html) {
  const tables = [];
  for (const tableMatch of String(html ?? '').matchAll(
    /<table\b[\s\S]*?<\/table>/gi
  )) {
    const rows = [];
    for (const rowMatch of tableMatch[0].matchAll(
      /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi
    )) {
      const cells = [...rowMatch[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(
        (cell) => cell[1].trim()
      );
      if (cells.length > 0) {
        rows.push(cells);
      }
    }
    if (rows.length >= 2) {
      tables.push({ headers: rows[0], rows: rows.slice(1) });
    }
  }
  return tables;
}

export function mapAttachmentTableColumns(markdown, extraHtml = '', baseUrl) {
  const columns = new Map();
  const withoutFences = stripFenceBlocks(markdown);
  const tables = [
    ...parseMarkdownTables(withoutFences),
    ...parseHtmlTables(`${withoutFences}\n${extraHtml}`)
  ];
  for (const table of tables) {
    const headers = table.headers.map(headerName);
    for (const row of table.rows) {
      row.forEach((cell, cellIndex) => {
        const column = headers[cellIndex];
        if (!column) {
          return;
        }
        for (const { url } of extractRemoteAttachments(cell, '', baseUrl)) {
          if (!columns.has(url)) {
            columns.set(url, column);
          }
        }
        for (const url of extractRemoteImageUrls(cell)) {
          if (!columns.has(url)) {
            columns.set(url, column);
          }
        }
      });
    }
  }
  return columns;
}

export function rewriteRemoteAttachmentUrls(markdown, replacements) {
  const source = String(markdown ?? '');
  return source
    .replace(
      MARKDOWN_IMAGE,
      (full, prefix, angleUrl, bareUrl, suffix) => {
        const url = angleUrl ?? bareUrl;
        const next = replacements.get(url);
        const card = readFileCard(url);
        if (!next || !card) {
          return full;
        }
        const name = card.text || '附件';
        return `[${name}](${markdownDestination(next)})`;
      }
    )
    .replace(
      MARKDOWN_LINK,
      (full, text, angleUrl, bareUrl, suffix, offset) => {
        if (offset > 0 && source[offset - 1] === '!') {
          return full;
        }
        const url = angleUrl ?? bareUrl;
        const next = replacements.get(url);
        if (!next) {
          return full;
        }
        return `[${text}](${markdownDestination(next)}${suffix}`;
      }
    )
    .replace(
      HTML_ANCHOR,
      (full, quote, url) => {
        const next = replacements.get(url);
        if (!next) {
          return full;
        }
        return full.replace(
          `${quote}${url}${quote}`,
          `${quote}${next}${quote}`
        );
      }
    )
    .replace(
      HTML_IMAGE,
      (full, prefix, quote, url) => {
        const next = replacements.get(url);
        const card = readFileCard(url);
        if (!next || !card) {
          return full;
        }
        return `[${card.text || '附件'}](${markdownDestination(next)})`;
      }
    )
    .replace(LAKE_CARD_TAG, (tag) => {
      const card = readFileCardTag(tag);
      const next = card ? replacements.get(card.url) : undefined;
      if (!card || !next) {
        return tag;
      }
      return `[${card.text || '附件'}](${markdownDestination(next)})`;
    });
}

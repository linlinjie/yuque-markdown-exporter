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
  const replace = (url) => replacements.get(url) ?? url;

  return String(markdown ?? '')
    .replace(
      MARKDOWN_IMAGE,
      (full, prefix, angleUrl, bareUrl, suffix) =>
        angleUrl === undefined
          ? `${prefix}${replace(bareUrl)}${suffix}`
          : `${prefix}<${replace(angleUrl)}>${suffix}`
    )
    .replace(
      HTML_IMAGE,
      (full, prefix, quote, url) => `${prefix}${quote}${replace(url)}${quote}`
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
        return `[${name}](${next})`;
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
        return angleUrl === undefined
          ? `[${text}](${next}${suffix}`
          : `[${text}](<${next}>${suffix}`;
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
        return `[${card.text || '附件'}](${next})`;
      }
    )
    .replace(LAKE_CARD_TAG, (tag) => {
      const card = readFileCardTag(tag);
      const next = card ? replacements.get(card.url) : undefined;
      if (!card || !next) {
        return tag;
      }
      return `[${card.text || '附件'}](${next})`;
    });
}

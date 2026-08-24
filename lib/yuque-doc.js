import { isStructuredDoc } from './sheet-parse.js';

const ORDINARY_DOC_TYPES = new Set(['Doc']);
const SHEET_DOC_TYPES = new Set(['Sheet', 'Table']);
const SHEET_DOC_FORMATS = new Set(['lakesheet', 'laketable']);
const ORDINARY_DOC_FORMATS = new Set(['lake', 'markdown', 'html', 'laketext']);

export const SHEET_ROOT_SELECTOR = [
  '.lake-sheet-canvas-container',
  '.lake-sheet-canvas',
  '[class*="lake-sheet-canvas"]'
].join(', ');

function decodeAppDataScript(text) {
  const match = String(text ?? '').match(
    /window\.appData\s*=\s*JSON\.parse\(\s*decodeURIComponent\(\s*"([^"]*)"\s*\)\s*\)/
  );
  if (!match) {
    return undefined;
  }
  try {
    return JSON.parse(decodeURIComponent(match[1]));
  } catch {
    return undefined;
  }
}

export function readEmbeddedAppData(doc = document) {
  const scripts = doc.scripts ?? doc.querySelectorAll?.('script') ?? [];
  for (const script of scripts) {
    const parsed = decodeAppDataScript(script.textContent);
    if (parsed?.doc || parsed?.book) {
      return parsed;
    }
  }
  return undefined;
}

export function readPageDocMeta(doc = document) {
  const appData = doc.defaultView?.appData || readEmbeddedAppData(doc);
  const data = appData?.doc;
  if (!data && appData?.book == null) {
    return undefined;
  }
  return {
    type: data?.type,
    format: data?.format,
    title: data?.title,
    slug: data?.slug,
    bookId: appData?.book?.id,
    body: data?.body,
    body_sheet: data?.body_sheet,
    body_table: data?.body_table,
    content: data?.content,
    body_asl: data?.body_asl
  };
}

export function isOrdinaryYuqueDoc(meta) {
  if (!meta) {
    return false;
  }
  if (SHEET_DOC_TYPES.has(meta.type) || SHEET_DOC_FORMATS.has(meta.format)) {
    return false;
  }
  return (
    ORDINARY_DOC_TYPES.has(meta.type) || ORDINARY_DOC_FORMATS.has(meta.format)
  );
}

export function pageLooksLikeSheet(doc = document) {
  const meta = readPageDocMeta(doc);
  if (isOrdinaryYuqueDoc(meta)) {
    return false;
  }
  if (meta?.type === 'Sheet' || meta?.format === 'lakesheet') {
    return true;
  }
  return (doc.querySelectorAll?.(SHEET_ROOT_SELECTOR)?.length ?? 0) > 0;
}

function unwrapDoc(payload, fallback = {}) {
  const data = payload?.data && typeof payload.data === 'object' ? payload.data : payload;
  if (!data || typeof data !== 'object') {
    return undefined;
  }
  return {
    type: data.type ?? fallback.type,
    format: data.format ?? fallback.format,
    title: data.title ?? fallback.title,
    slug: data.slug ?? fallback.slug,
    body: data.body,
    body_sheet: data.body_sheet,
    body_table: data.body_table,
    content: data.content ?? data.body_asl,
    body_asl: data.body_asl
  };
}

async function fetchDocCandidate(fetchImpl, url) {
  const response = await fetchImpl(url, {
    credentials: 'include',
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      'X-Requested-With': 'XMLHttpRequest'
    }
  });
  if (!response.ok) {
    return undefined;
  }
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  if (contentType.includes('text/html')) {
    return undefined;
  }
  return unwrapDoc(await response.json());
}

export async function fetchPageDocument({
  doc = document,
  fetchImpl,
  locationHref = doc.location?.href,
  includeOrdinaryDoc = false
} = {}) {
  const meta = readPageDocMeta(doc);
  let url;
  try {
    url = new URL(locationHref);
  } catch {
    return isStructuredDoc(meta) || includeOrdinaryDoc ? meta : undefined;
  }

  const isOrdinaryDoc =
    meta?.type === 'Doc' &&
    meta.format !== 'lakesheet' &&
    meta.format !== 'laketable';
  if (isOrdinaryDoc && !includeOrdinaryDoc) {
    return undefined;
  }

  const fetchFn =
    fetchImpl ??
    doc.defaultView?.fetch?.bind(doc.defaultView) ??
    globalThis.fetch.bind(globalThis);
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.at(-1)?.toLowerCase() === 'markdown') {
    segments.pop();
  }
  const slug = meta?.slug || segments.at(-1);
  const bookId = meta?.bookId;
  const candidates = [];

  if (bookId && slug) {
    candidates.push(
      `${url.origin}/api/docs/${encodeURIComponent(slug)}?book_id=${encodeURIComponent(bookId)}&merge_dynamic_data=true`
    );
  }
  if (segments.length >= 3 && slug) {
    candidates.push(
      `${url.origin}/api/v2/repos/${encodeURIComponent(segments[0])}/${encodeURIComponent(segments[1])}/docs/${encodeURIComponent(slug)}`
    );
  }

  for (const candidate of candidates) {
    try {
      const data = await fetchDocCandidate(fetchFn, candidate);
      if (data && (isStructuredDoc(data) || includeOrdinaryDoc)) {
        return { ...meta, ...data };
      }
    } catch {
      // Try the next candidate.
    }
  }

  return isStructuredDoc(meta) || includeOrdinaryDoc ? meta : undefined;
}

function isYuqueAssetHost(hostname) {
  return /(^|\.)yuque\.com$/i.test(hostname) || /(^|\.)nlark\.com$/i.test(hostname);
}

export function needsPageSessionFetch(url) {
  try {
    const parsed = new URL(url);
    if (!/(^|\.)yuque\.com$/i.test(parsed.hostname)) {
      return false;
    }
    return /\/(?:attachments|r\/attach|api\/(?:v2\/)?(?:attachments|filetransfer))\b/i.test(
      `${parsed.pathname}${parsed.search}`
    );
  } catch {
    return false;
  }
}

export function attachmentDownloadUrls(url) {
  const urls = [];
  try {
    const parsed = new URL(url);
    urls.push(parsed.href);
    if (
      parsed.pathname.startsWith('/attachments/') &&
      !parsed.pathname.startsWith('/api/')
    ) {
      urls.push(`${parsed.origin}/api/v2${parsed.pathname}${parsed.search}`);
    }
  } catch {
    if (url) {
      urls.push(url);
    }
  }
  return [...new Set(urls)];
}

function isAllowedFileUrl(url, locationHref) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  if (isYuqueAssetHost(parsed.hostname)) {
    return true;
  }
  try {
    return new URL(locationHref).origin === parsed.origin;
  } catch {
    return false;
  }
}

export function encodeFileBytes(bytes) {
  const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
  let binary = '';
  const chunkSize = 0x8000;
  for (let index = 0; index < source.length; index += chunkSize) {
    binary += String.fromCharCode(...source.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

export function decodeFileBytes(value) {
  const binary = atob(String(value ?? ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function fetchFileCandidate(fetchFn, url) {
  const response = await fetchFn(url, {
    credentials: 'include',
    cache: 'no-store',
    headers: {
      Accept: '*/*',
      'X-Requested-With': 'XMLHttpRequest'
    }
  });
  const contentType = response.headers.get('content-type') || '';
  if (!response.ok) {
    return { status: response.status, contentType };
  }
  if (contentType.toLowerCase().includes('text/html')) {
    return { status: 401, contentType };
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  return {
    status: response.status,
    contentType,
    dataBase64: encodeFileBytes(bytes),
    finalUrl: response.url || url
  };
}

export async function fetchPageFile({
  url,
  fetchImpl,
  locationHref = globalThis.location?.href
} = {}) {
  const fetchFn = fetchImpl ?? globalThis.fetch.bind(globalThis);
  let last = { status: 0 };
  for (const candidate of attachmentDownloadUrls(url)) {
    if (!isAllowedFileUrl(candidate, locationHref)) {
      last = { status: 0, message: '不支持的附件地址' };
      continue;
    }
    try {
      const result = await fetchFileCandidate(fetchFn, candidate);
      if (result.dataBase64) {
        return result;
      }
      last = result;
    } catch (error) {
      last = {
        status: 0,
        message: error instanceof Error ? error.message : String(error)
      };
    }
  }
  return last;
}

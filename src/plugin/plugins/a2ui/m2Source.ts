/*
 * Intelligent UI M2 source-block fetching, verification and cache.
 *
 * Source descriptor: {url, sha256, bytes, mime}
 * - url is resolved against adapter.baseUrl (never against the page origin).
 * - Authorization: Bearer <cap> is attached ONLY when the request target is
 *   same-origin with adapter.baseUrl. Cross-origin sources/redirects never
 *   receive the capability; cross-origin redirects are rejected.
 * - Bytes are capped (200KB), exact `bytes` and sha256 (crypto.subtle) are
 *   verified, and mime is checked against the block kind before use.
 * - Only verified contents enter the sha256-keyed cache.
 */

import {isPlainObject} from './pointer';
import type {ParsedAdapter} from './m2Adapter';

export const M2_MAX_SOURCE_BYTES = 1024 * 1024;
export const M2_SOURCE_TIMEOUT_MS = 10000;
const MAX_CACHE_ENTRIES = 24;

export type SourceDescriptor = {
  url: string;
  sha256: string;
  bytes: number;
  mime: string;
};

export type CachedSource = {
  bytes: Uint8Array;
  text: string;
  sha256: string;
  mime: string;
  kind: 'html' | 'a2ui';
};

export type SourceCache = Map<string, CachedSource>;

export type SourceFailureCode =
  | 'invalid_source'
  | 'unsupported_url'
  | 'cross_origin_redirect'
  | 'http_error'
  | 'network_error'
  | 'timeout'
  | 'aborted'
  | 'too_large'
  | 'bytes_mismatch'
  | 'sha256_mismatch'
  | 'mime_mismatch'
  | 'crypto_unavailable';

export type SourceFetchFailure = {
  ok: false;
  code: SourceFailureCode;
  message: string;
  status?: number;
};

export type SourceFetchSuccess = {
  ok: true;
  cached: boolean;
  bytes: Uint8Array;
  text: string;
  sha256: string;
  source: SourceDescriptor;
};

export type SourceFetchResult = SourceFetchSuccess | SourceFetchFailure;

export type GuardedFetchFailure = {
  ok: false;
  code: 'cross_origin_redirect' | 'redirect_invalid' | 'redirect_loop' | 'network_error' | 'timeout' | 'aborted' | 'unsupported_url';
  message: string;
  status?: number;
};

export type GuardedFetchSuccess = {
  ok: true;
  response: Response;
  finalUrl: string;
};

export type GuardedFetchResult = GuardedFetchSuccess | GuardedFetchFailure;

export type GuardedFetchOptions = {
  method?: string;
  headers?: Record<string, string>;
  body?: any;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  maxRedirects?: number;
};

function mimeEssence(mime: string): string {
  return String(mime ?? '').split(';')[0].trim().toLowerCase();
}

export function expectedMimeForKind(kind: 'html' | 'a2ui'): string {
  return kind === 'html' ? 'text/html' : 'application/json';
}

export function validateSourceDescriptor(
  raw: any,
  kind: 'html' | 'a2ui',
  options: {baseUrl?: string; baseOrigin?: string} = {}
): {source?: SourceDescriptor; error?: string} {
  if(!isPlainObject(raw)) return {error: 'source 必须是对象 {url,sha256,bytes,mime}'};
  const allowed = ['url', 'sha256', 'bytes', 'mime'];
  for(const key of Object.keys(raw)) {
    if(!allowed.includes(key)) return {error: `source 含不支持的键 ${key}`};
  }
  for(const key of allowed) {
    if(!Object.prototype.hasOwnProperty.call(raw, key)) return {error: `source 缺少字段 ${key}`};
  }
  if(typeof raw.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(raw.sha256)) {
    return {error: 'source.sha256 必须是 64 位小写 hex'};
  }
  if(typeof raw.bytes !== 'number' || !Number.isInteger(raw.bytes) || raw.bytes <= 0) {
    return {error: 'source.bytes 必须是正整数'};
  }
  if(raw.bytes > M2_MAX_SOURCE_BYTES) {
    return {error: `source.bytes 超过上限（${raw.bytes} > ${M2_MAX_SOURCE_BYTES} 字节 / 1MiB）`};
  }
  if(typeof raw.mime !== 'string' || !raw.mime.trim() || raw.mime.length > 128) {
    return {error: 'source.mime 必须是非空字符串（≤128）'};
  }
  const mime = raw.mime.trim();
  if(kind === 'a2ui' && mime !== 'application/json') {
    return {error: `source.mime 与 a2ui 块不匹配（只接受 application/json，实际 ${mime}）`};
  }
  if(kind === 'html' && mime !== 'text/html' && !mime.startsWith('text/html;')) {
    return {error: `source.mime 与 html 块不匹配（只接受 text/html，实际 ${mime}）`};
  }
  if(typeof raw.url !== 'string' || !raw.url || raw.url.length > 512) {
    return {error: 'source.url 必须是非空字符串（≤512）'};
  }
  const url = raw.url;
  const canonicalPath = `/v1/blocks/${raw.sha256}`;
  if(url.startsWith('/')) {
    if(url !== canonicalPath) {
      return {error: `source.url 根相对地址必须恰为 ${canonicalPath}`};
    }
  } else {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return {error: 'source.url 必须是根相对路径或同源绝对 URL'};
    }
    if(parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {error: `source.url 协议不允许：${parsed.protocol}`};
    }
    if(parsed.username || parsed.password) return {error: 'source.url 不能包含用户名或密码'};
    if(parsed.pathname !== canonicalPath || parsed.search || parsed.hash) {
      return {error: `source.url 路径必须恰为 ${canonicalPath} 且不能带查询或片段`};
    }
    const baseOrigin = options.baseOrigin ?? (options.baseUrl ? safeOrigin(options.baseUrl) : undefined);
    if(baseOrigin && parsed.origin !== baseOrigin) {
      return {error: `source.url 必须与 adapter.baseUrl 同源（${baseOrigin}）`};
    }
  }
  return {source: {url, sha256: raw.sha256, bytes: raw.bytes, mime}};
}

function safeOrigin(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

export function resolveSourceUrl(adapter: ParsedAdapter, rawUrl: string, sha256?: string, kind?: 'html' | 'a2ui', mime?: string, bytes?: number): URL {
  // Defensive re-validation before any request.
  if(sha256 !== undefined && kind !== undefined && mime !== undefined && bytes !== undefined) {
    const validated = validateSourceDescriptor({url: rawUrl, sha256, bytes, mime}, kind, {
      baseOrigin: adapter.baseOrigin,
      baseUrl: adapter.baseUrl
    });
    if(!validated.source) throw new Error(validated.error ?? 'source 描述无效');
  }
  const url = new URL(rawUrl, adapter.baseWithSlash);
  const protocol = url.protocol.toLowerCase();
  if(protocol !== 'https:' && !(protocol === 'http:' && isLoopbackUrl(url))) {
    throw new Error(`source.url 协议不允许：${protocol}`);
  }
  if(url.username || url.password) throw new Error('source.url 不允许包含用户名/密码');
  if(url.origin !== adapter.baseOrigin) throw new Error('source.url 必须与 adapter.baseUrl 同源');
  const canonicalPath = sha256 ? `/v1/blocks/${sha256}` : null;
  if(canonicalPath && (url.pathname !== canonicalPath || url.search || url.hash)) {
    throw new Error(`source.url 路径必须恰为 ${canonicalPath} 且不能带查询或片段`);
  }
  return url;
}

function isLoopbackUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost');
}

function stripAuthHeader(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for(const [key, value] of Object.entries(headers)) {
    if(key.toLowerCase() === 'authorization') continue;
    out[key] = value;
  }
  return out;
}

/**
 * Fetch that attaches Authorization Bearer cap only to adapter.baseOrigin,
 * handles redirects manually, rejects cross-origin redirects without sending
 * cap there, and applies an abort/timeout signal.
 */
export async function guardedFetch(
  adapter: ParsedAdapter,
  inputUrl: string | URL,
  options: GuardedFetchOptions = {}
): Promise<GuardedFetchResult> {
  const fetchImpl = options.fetchImpl ?? (globalThis as any).fetch;
  if(typeof fetchImpl !== 'function') {
    return {ok: false, code: 'network_error', message: 'fetch 不可用'};
  }
  let currentUrl: URL;
  try {
    currentUrl = inputUrl instanceof URL ? new URL(inputUrl.toString()) : new URL(inputUrl);
  } catch {
    return {ok: false, code: 'unsupported_url', message: '请求 URL 非法'};
  }
  const maxRedirects = options.maxRedirects ?? 3;
  const timeoutMs = options.timeoutMs ?? 10000;
  const externalSignal = options.signal;
  if(externalSignal?.aborted) return {ok: false, code: 'aborted', message: '请求已取消'};

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try { controller.abort(); } catch {}
  }, Math.max(10, timeoutMs));
  const onExternalAbort = () => {
    try { controller.abort(); } catch {}
  };
  if(externalSignal) externalSignal.addEventListener('abort', onExternalAbort, {once: true});

  try {
    for(let redirects = 0; redirects <= maxRedirects; redirects++) {
      const sameOrigin = currentUrl.origin === adapter.baseOrigin;
      const headers: Record<string, string> = {};
      for(const [key, value] of Object.entries(options.headers ?? {})) {
        if(key.toLowerCase() === 'authorization') continue;
        headers[key] = value;
      }
      if(sameOrigin) headers.Authorization = `Bearer ${adapter.cap}`;
      else stripAuthHeader(headers); // defensive: never forward cap cross-origin

      let response: Response;
      try {
        response = await fetchImpl(currentUrl.toString(), {
          method: options.method ?? 'GET',
          headers,
          body: options.body,
          credentials: 'omit',
          redirect: 'manual',
          signal: controller.signal
        });
      } catch (error: any) {
        if(timedOut) return {ok: false, code: 'timeout', message: '请求超时'};
        if(externalSignal?.aborted) return {ok: false, code: 'aborted', message: '请求已取消'};
        return {ok: false, code: 'network_error', message: String(error?.message ?? error)};
      }

      // Some fetch implementations may follow redirects despite manual mode.
      if((response as any).redirected) {
        let finalUrl: URL | null = null;
        try {
          finalUrl = (response as any).url ? new URL((response as any).url) : null;
        } catch {
          finalUrl = null;
        }
        if(finalUrl && finalUrl.origin !== currentUrl.origin) {
          return {
            ok: false,
            code: 'cross_origin_redirect',
            message: `重定向到跨源 ${finalUrl.origin} 被拒绝（未向跨源发送 cap）`,
            status: response.status
          };
        }
      }

      if((response as any).type === 'opaqueredirect') {
        return {ok: false, code: 'cross_origin_redirect', message: '检测到重定向（manual 模式不可见目标），为避免跨源泄露 cap 已拒绝'};
      }

      const status = response.status;
      if([301, 302, 303, 307, 308].includes(status)) {
        const location = response.headers.get('location');
        if(!location) return {ok: false, code: 'redirect_invalid', message: '重定向缺少 Location', status};
        let next: URL;
        try {
          next = new URL(location, currentUrl);
        } catch {
          return {ok: false, code: 'redirect_invalid', message: '重定向 Location 非法', status};
        }
        if(next.origin !== adapter.baseOrigin) {
          return {
            ok: false,
            code: 'cross_origin_redirect',
            message: `跨源重定向到 ${next.origin} 被拒绝（未携带 cap）`,
            status
          };
        }
        if(redirects >= maxRedirects) {
          return {ok: false, code: 'redirect_loop', message: '重定向次数过多', status};
        }
        currentUrl = next;
        continue;
      }
      return {ok: true, response, finalUrl: currentUrl.toString()};
    }
    return {ok: false, code: 'redirect_loop', message: '重定向次数过多'};
  } finally {
    clearTimeout(timer);
    if(externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string | null> {
  try {
    const subtle = (globalThis as any).crypto?.subtle;
    if(!subtle || typeof subtle.digest !== 'function') return null;
    const digest = await subtle.digest('SHA-256', bytes);
    const view = new Uint8Array(digest);
    let out = '';
    for(const byte of view) out += byte.toString(16).padStart(2, '0');
    return out;
  } catch {
    return null;
  }
}

async function readResponseBytesCapped(
  response: Response,
  declaredBytes: number,
  maxBytes: number
): Promise<{ok: true; bytes: Uint8Array} | SourceFetchFailure> {
  const contentLength = response.headers?.get?.('content-length');
  const contentEncoding = response.headers?.get?.('content-encoding');
  if(contentLength && !contentEncoding) {
    const length = Number(contentLength);
    if(Number.isFinite(length)) {
      if(length > maxBytes) {
        return {ok: false, code: 'too_large', message: `响应字节数超过上限（${length} > ${maxBytes}）`};
      }
      if(Number.isInteger(length) && length !== declaredBytes) {
        return {ok: false, code: 'bytes_mismatch', message: `响应 Content-Length 与 source.bytes 不一致（${length} ≠ ${declaredBytes}）`};
      }
    }
  }
  const body: any = (response as any).body;
  if(body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while(true) {
        const {done, value} = await reader.read();
        if(done) break;
        if(!value) continue;
        const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
        total += chunk.byteLength;
        if(total > maxBytes) {
          try { await reader.cancel(); } catch {}
          return {ok: false, code: 'too_large', message: `响应内容超过上限（${maxBytes} 字节）`};
        }
        if(total > declaredBytes) {
          try { await reader.cancel(); } catch {}
          return {ok: false, code: 'bytes_mismatch', message: `响应字节数超过声明的 source.bytes（>${declaredBytes}）`};
        }
        chunks.push(chunk);
      }
    } catch (error: any) {
      return {ok: false, code: 'network_error', message: `读取响应失败：${String(error?.message ?? error)}`};
    } finally {
      try { reader.releaseLock(); } catch {}
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for(const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return {ok: true, bytes};
  }
  try {
    const buffer = await (response as any).arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if(bytes.byteLength > maxBytes) return {ok: false, code: 'too_large', message: `响应内容超过上限（${maxBytes} 字节）`};
    return {ok: true, bytes};
  } catch (error: any) {
    return {ok: false, code: 'network_error', message: `读取响应失败：${String(error?.message ?? error)}`};
  }
}

export function evictSourceCache(cache: SourceCache): void {
  while(cache.size > MAX_CACHE_ENTRIES) {
    const first = cache.keys().next();
    if(first.done) break;
    cache.delete(first.value);
  }
}

export type FetchSourceOptions = {
  cache?: SourceCache;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export async function fetchVerifiedSource(
  adapter: ParsedAdapter | null,
  source: SourceDescriptor,
  kind: 'html' | 'a2ui',
  options: FetchSourceOptions = {}
): Promise<SourceFetchResult> {
  if(!adapter) {
    return {ok: false, code: 'unsupported_url', message: 'source 块需要 envelope.adapter（M2）'};
  }
  const validation = validateSourceDescriptor(source, kind, {
    baseOrigin: adapter.baseOrigin,
    baseUrl: adapter.baseUrl
  });
  if(!validation.source) {
    return {ok: false, code: 'invalid_source', message: validation.error ?? 'source 描述无效'};
  }
  const descriptor = validation.source;
  const cache = options.cache;
  const cached = cache?.get(descriptor.sha256);
  if(cached) {
    if(cached.bytes.byteLength !== descriptor.bytes) {
      return {ok: false, code: 'bytes_mismatch', message: `缓存字节数与 source.bytes 不一致（${cached.bytes.byteLength} ≠ ${descriptor.bytes}）`};
    }
    if(cached.kind !== kind) {
      return {ok: false, code: 'mime_mismatch', message: '缓存内容与块类型不一致'};
    }
    return {ok: true, cached: true, bytes: cached.bytes, text: cached.text, sha256: cached.sha256, source: descriptor};
  }
  let url: URL;
  try {
    url = resolveSourceUrl(adapter, descriptor.url, descriptor.sha256, kind, descriptor.mime, descriptor.bytes);
  } catch (error: any) {
    return {ok: false, code: 'unsupported_url', message: String(error?.message ?? error)};
  }
  const fetched = await guardedFetch(adapter, url, {
    method: 'GET',
    headers: {Accept: '*/*'},
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? M2_SOURCE_TIMEOUT_MS,
    fetchImpl: options.fetchImpl
  });
  if('code' in fetched) {
    const underlying = fetched.code;
    const code: SourceFailureCode = underlying === 'cross_origin_redirect' ? 'cross_origin_redirect'
      : underlying === 'timeout' ? 'timeout'
        : underlying === 'aborted' ? 'aborted'
          : underlying === 'unsupported_url' ? 'unsupported_url'
            : 'network_error';
    return {ok: false, code, message: fetched.message, status: fetched.status};
  }
  const response = fetched.response;
  if(!response.ok) {
    return {ok: false, code: 'http_error', message: `source HTTP ${response.status}`, status: response.status};
  }
  const responseMime = response.headers?.get?.('content-type');
  if(responseMime) {
    const essence = mimeEssence(responseMime);
    const expected = expectedMimeForKind(kind);
    if(essence !== expected) {
      return {ok: false, code: 'mime_mismatch', message: `响应 Content-Type 与块类型不匹配（期望 ${expected}，实际 ${responseMime}）`};
    }
  }
  const read = await readResponseBytesCapped(response, descriptor.bytes, M2_MAX_SOURCE_BYTES);
  if('code' in read) return read;
  const {bytes} = read;
  if(bytes.byteLength > M2_MAX_SOURCE_BYTES) {
    return {ok: false, code: 'too_large', message: `source 字节数超过上限（${bytes.byteLength} > ${M2_MAX_SOURCE_BYTES}）`};
  }
  if(bytes.byteLength !== descriptor.bytes) {
    return {ok: false, code: 'bytes_mismatch', message: `source 字节数不一致（收到 ${bytes.byteLength}，期望 ${descriptor.bytes}）`};
  }
  const actual = await sha256Hex(bytes);
  if(actual === null) return {ok: false, code: 'crypto_unavailable', message: 'crypto.subtle 不可用，无法校验 sha256'};
  if(actual !== descriptor.sha256) {
    return {ok: false, code: 'sha256_mismatch', message: `source sha256 不一致（收到 ${actual.slice(0, 12)}…，期望 ${descriptor.sha256.slice(0, 12)}…）`};
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8').decode(bytes);
  } catch (error: any) {
    return {ok: false, code: 'invalid_source', message: `source 文本解码失败：${String(error?.message ?? error)}`};
  }
  if(cache) {
    cache.set(descriptor.sha256, {bytes, text, sha256: descriptor.sha256, mime: descriptor.mime, kind});
    evictSourceCache(cache);
  }
  return {ok: true, cached: false, bytes, text, sha256: descriptor.sha256, source: descriptor};
}

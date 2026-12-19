/*
 * Intelligent UI M2 envelope.adapter parsing / validation.
 *
 * Envelope adapter: {baseUrl, cap, actions?, sse?}
 * - baseUrl must be an absolute http(s) URL; http is only accepted for
 *   loopback local testing (localhost / 127.0.0.1 / ::1). Relative baseUrl
 *   (page origin) is never used.
 * - cap is required (non-empty bearer capability).
 * - actions defaults to "/v1/actions"; sse defaults to "/v1/ui/{id}/events".
 *   Both are resolved against baseUrl (never against document.location) and
 *   must stay on the adapter's origin. `sse: false`/null explicitly disables
 *   SSE subscription.
 */

import {isPlainObject} from './pointer';

export type ParsedAdapter = {
  baseUrl: string;
  baseWithSlash: string;
  baseOrigin: string;
  cap: string;
  actionsUrl: string;
  actionsPath: string;
  sseTemplate: string;
  sseEnabled: boolean;
  key: string;
};

export type ParseAdapterResult = {
  adapter: ParsedAdapter | null;
  error?: string;
};

function isLoopbackHost(hostname: string): boolean {
  const host = String(hostname ?? '').toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost');
}

export function isAllowedAdapterUrl(url: URL): boolean {
  if(url.protocol === 'https:') return true;
  if(url.protocol === 'http:') return isLoopbackHost(url.hostname);
  return false;
}

export function parseEnvelopeAdapter(raw: any): ParseAdapterResult {
  if(raw === undefined || raw === null) return {adapter: null};
  if(!isPlainObject(raw)) return {adapter: null, error: 'adapter 必须是对象'};
  if(typeof raw.baseUrl !== 'string' || !raw.baseUrl.trim()) {
    return {adapter: null, error: 'adapter.baseUrl 必填且必须是绝对 http(s) 地址'};
  }
  let base: URL;
  try {
    base = new URL(raw.baseUrl.trim());
  } catch {
    return {adapter: null, error: 'adapter.baseUrl 不是合法绝对 URL（禁止相对页面 origin）'};
  }
  if(base.username || base.password) return {adapter: null, error: 'adapter.baseUrl 不允许包含用户名/密码'};
  if(!isAllowedAdapterUrl(base)) {
    return {adapter: null, error: 'adapter.baseUrl 仅支持 https://（或本地测试 http://localhost/127.0.0.1）'};
  }
  base.hash = '';
  if(!base.pathname.endsWith('/')) base.pathname += '/';
  const baseWithSlash = base.toString();
  const baseOrigin = base.origin;

  if(typeof raw.cap !== 'string' || !raw.cap.trim()) {
    return {adapter: null, error: 'adapter.cap 必填（Bearer 能力令牌）'};
  }
  const cap = raw.cap.trim();
  if(cap.length > 512 || /[\s\u0000-\u001F\u007F]/.test(cap)) {
    return {adapter: null, error: 'adapter.cap 格式非法'};
  }

  const actionsRaw = raw.actions === undefined ? '/v1/actions' : raw.actions;
  if(typeof actionsRaw !== 'string' || !actionsRaw.trim()) {
    return {adapter: null, error: 'adapter.actions 必须是非空字符串'};
  }
  let actions: URL;
  try {
    actions = new URL(actionsRaw.trim(), baseWithSlash);
  } catch {
    return {adapter: null, error: 'adapter.actions 不是合法 URL'};
  }
  if(!isAllowedAdapterUrl(actions)) return {adapter: null, error: 'adapter.actions 协议不允许'};
  if(actions.origin !== baseOrigin) return {adapter: null, error: 'adapter.actions 必须与 baseUrl 同源'};
  actions.hash = '';

  let sseEnabled = true;
  let sseRaw: any = '/v1/ui/{id}/events';
  if(raw.sse === false || raw.sse === null) {
    sseEnabled = false;
  } else if(raw.sse !== undefined) {
    if(typeof raw.sse !== 'string' || !raw.sse.trim()) {
      return {adapter: null, error: 'adapter.sse 必须是字符串或 false'};
    }
    sseRaw = raw.sse.trim();
  }
  let sseTemplate = '';
  if(sseEnabled) {
    sseTemplate = sseRaw;
    const probe = sseTemplate.replace(/\{id\}/g, 'probe');
    let sseUrl: URL;
    try {
      sseUrl = new URL(probe, baseWithSlash);
    } catch {
      return {adapter: null, error: 'adapter.sse 模板不是合法 URL'};
    }
    if(!isAllowedAdapterUrl(sseUrl)) return {adapter: null, error: 'adapter.sse 协议不允许'};
    if(sseUrl.origin !== baseOrigin) return {adapter: null, error: 'adapter.sse 必须与 baseUrl 同源'};
  }

  const key = [base.href, cap, actions.toString(), sseEnabled ? sseTemplate : 'disabled'].join('\u0000');
  return {
    adapter: {
      baseUrl: base.origin + (base.pathname === '/' ? '' : base.pathname.replace(/\/$/, '')),
      baseWithSlash,
      baseOrigin,
      cap,
      actionsUrl: actions.toString(),
      actionsPath: raw.actions === undefined ? '/v1/actions' : actionsRaw.trim(),
      sseTemplate,
      sseEnabled,
      key
    }
  };
}

export function buildAdapterSseUrl(adapter: ParsedAdapter, uiId: string, since?: number): string {
  const filled = adapter.sseTemplate.replace(/\{id\}/g, encodeURIComponent(uiId));
  const url = new URL(filled, adapter.baseWithSlash);
  if(url.origin !== adapter.baseOrigin) throw new Error('adapter.sse 解析后与 baseUrl 不同源');
  if(since !== undefined && Number.isFinite(since)) url.searchParams.set('since', String(Math.max(0, Math.floor(since))));
  return url.toString();
}

export function buildAdapterSnapshotUrl(adapter: ParsedAdapter, uiId: string): string {
  const url = new URL(`/v1/ui/${encodeURIComponent(uiId)}`, adapter.baseWithSlash);
  if(url.origin !== adapter.baseOrigin) throw new Error('snapshot URL 与 baseUrl 不同源');
  return url.toString();
}

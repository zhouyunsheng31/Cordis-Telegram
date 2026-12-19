/*
 * Intelligent UI M2 HTTP client helpers: action submission (POST /v1/actions)
 * and snapshot fetching (GET /v1/ui/{uiId}).
 *
 * - Exactly the 12 contract fields in the action body.
 * - Bearer cap only to adapter.baseUrl origin; redirects guarded manually.
 * - action messageId MUST come from the authenticated snapshot root-level
 *   `botMessageId` (never the local peerId:mid); snapshot identity fields do
 *   not overwrite local state keys or original-message positioning.
 * - Network failure/timeout returns a retryable error and the caller reuses
 *   the exact same submissionId + body.
 */

import {isPlainObject} from './pointer';
import type {ParsedAdapter} from './m2Adapter';
import {buildAdapterSnapshotUrl} from './m2Adapter';
import {guardedFetch} from './m2Source';

const ACTION_TIMEOUT_MS = 15000;
const SNAPSHOT_TIMEOUT_MS = 10000;

export type M2LocalIdentity = {
  accountId: string;
  botId: string;
  conversationId: string;
  localMessageId: string;
  localMessageIdSource: 'mid' | 'messageId' | 'fallback';
  identitySource: 'context' | 'fallback';
};

export type M2ActionBody = {
  accountId: string;
  botId: string;
  conversationId: string;
  messageId: string;
  uiId: string;
  blockId: string;
  surfaceId: string;
  revision: number;
  submissionId: string;
  event: string;
  values: Record<string, any>;
  snapshot: Record<string, any>;
};

export type M2Ack = {
  ok: true;
  submissionId: string;
  uiId?: string;
  blockId?: string;
  revision?: number;
  status?: string;
  delivery?: string;
  duplicate?: boolean;
  summary?: string;
  result?: any;
  telegramEdit?: string;
  [key: string]: any;
};

export type M2ErrorInfo = {
  code: string;
  message: string;
  retryable: boolean;
  currentRevision?: number;
  status?: number;
  [key: string]: any;
};

export type M2ActionSuccess = {ok: true; ack: M2Ack; status: number};
export type M2ActionFailure = {ok: false; error: M2ErrorInfo; status?: number};
export type M2ActionResponse = M2ActionSuccess | M2ActionFailure;

export type M2SnapshotUi = {
  version?: string;
  id?: string;
  revision: number;
  blocks: any[];
  fallback?: string;
  dataModels?: Record<string, any>;
  [key: string]: any;
};

export type M2SnapshotSuccess = {
  ok: true;
  botMessageId: string | null;
  hasBotMessageId: boolean;
  ui: M2SnapshotUi;
  raw: any;
  status: number;
};

export type M2SnapshotFailure = {ok: false; error: M2ErrorInfo; status?: number};
export type M2SnapshotResponse = M2SnapshotSuccess | M2SnapshotFailure;

function stringId(value: any): string | null {
  if(value === undefined || value === null) return null;
  if(typeof value === 'object') {
    const nested = value.userId ?? value.user_id ?? value.id ?? value.peerId;
    if(nested !== undefined && nested !== null) return String(nested);
    return null;
  }
  const text = String(value).trim();
  return text ? text : null;
}

/**
 * Derive local identity fields from available render context/state.
 * accountId prefers hook (app.account.getMyId()); botId = fromId ?? peerId;
 * conversationId = tg:<peerId>:<threadId|0> (private chat: tg:<botId>:0).
 * messageId here is only the local display mid (never used for M2 actions;
 * actions use snapshot.botMessageId).
 */
export function deriveLocalIdentity(renderContext: any, getAccountId?: () => any): M2LocalIdentity {
  const message = renderContext?.message;
  let accountRaw: any;
  try {
    accountRaw = getAccountId ? getAccountId() : undefined;
  } catch {
    accountRaw = undefined;
  }
  if(accountRaw === undefined || accountRaw === null || accountRaw === '') {
    accountRaw = renderContext?.accountId ?? message?.accountId ?? renderContext?.myId ?? message?.myId;
  }
  const accountId = stringId(accountRaw) ?? 'anon';
  const identitySource: 'context' | 'fallback' = (accountRaw !== undefined && accountRaw !== null && accountRaw !== '') ? 'context' : 'fallback';

  const botRaw = renderContext?.botId ?? message?.botId ?? renderContext?.fromId ?? message?.fromId ?? message?.from_id ?? renderContext?.peerId ?? message?.peerId;
  const botId = stringId(botRaw) ?? 'bot';

  const peerRaw = renderContext?.peerId ?? message?.peerId ?? renderContext?.conversationPeerId;
  const peerId = stringId(peerRaw) ?? botId;
  const threadRaw = renderContext?.threadId ?? message?.threadId ?? message?.thread_id ?? 0;
  const threadId = typeof threadRaw === 'number' && Number.isFinite(threadRaw) ? threadRaw : (Number.isFinite(Number(threadRaw)) ? Number(threadRaw) : 0);
  const conversationId = typeof renderContext?.conversationId === 'string' && renderContext.conversationId ?
    renderContext.conversationId :
    `tg:${peerId}:${threadId}`;

  let localMessageId: string | null = stringId(renderContext?.mid ?? message?.mid);
  let localSource: M2LocalIdentity['localMessageIdSource'] = 'mid';
  if(!localMessageId && typeof renderContext?.messageId === 'string' && renderContext.messageId) {
    const parts = renderContext.messageId.split(':');
    localMessageId = parts.length > 1 ? parts[parts.length - 1] : renderContext.messageId;
    localSource = 'messageId';
  }
  if(!localMessageId) {
    localMessageId = '0';
    localSource = 'fallback';
  }
  return {accountId, botId, conversationId, localMessageId, localMessageIdSource: localSource, identitySource};
}

export function buildM2ActionBody(input: {
  identity: Pick<M2LocalIdentity, 'accountId' | 'botId' | 'conversationId'>;
  botMessageId: string;
  uiId: string;
  blockId: string;
  surfaceId: string;
  revision: number;
  submissionId: string;
  event: string;
  values: any;
  snapshot: any;
}): M2ActionBody {
  return {
    accountId: String(input.identity.accountId),
    botId: String(input.identity.botId),
    conversationId: String(input.identity.conversationId),
    messageId: String(input.botMessageId),
    uiId: String(input.uiId),
    blockId: String(input.blockId),
    surfaceId: String(input.surfaceId ?? ''),
    revision: Math.max(1, Math.floor(Number(input.revision) || 1)),
    submissionId: String(input.submissionId),
    event: String(input.event),
    values: isPlainObject(input.values) ? input.values : {value: input.values},
    snapshot: isPlainObject(input.snapshot) ? input.snapshot : {}
  };
}

function errorFromStatus(status: number): M2ErrorInfo {
  if(status === 401) return {code: 'unauthorized', message: '界面连接已过期或凭据失效', retryable: false, status};
  if(status === 403) return {code: 'forbidden_identity', message: '提交身份与绑定不一致，请刷新', retryable: false, status};
  if(status === 404) return {code: 'not_found', message: '界面或块不存在', retryable: false, status};
  if(status === 409) return {code: 'stale_revision', message: '界面版本已更新，请刷新后重试', retryable: false, status};
  if(status === 413) return {code: 'payload_too_large', message: '提交内容超过大小限制', retryable: false, status};
  if(status === 429) return {code: 'rate_limited', message: '提交过于频繁，请稍后重试', retryable: true, status};
  if(status >= 500) return {code: 'upstream_unavailable', message: `适配器服务暂不可用（HTTP ${status}）`, retryable: true, status};
  return {code: `http_${status}`, message: `适配器返回 HTTP ${status}`, retryable: false, status};
}

function normalizeErrorPayload(data: any, status?: number): M2ErrorInfo | null {
  if(!isPlainObject(data) || !isPlainObject(data.error)) return null;
  const err = data.error;
  const code = typeof err.code === 'string' && err.code ? err.code : (status !== undefined ? errorFromStatus(status).code : 'unknown_error');
  const message = typeof err.message === 'string' && err.message ? err.message : (status !== undefined ? errorFromStatus(status).message : '请求失败');
  const retryable = typeof err.retryable === 'boolean' ? err.retryable : (code === 'wake_failed' || code === 'upstream_unavailable' || code === 'rate_limited' || code === 'submission_in_progress' || (status !== undefined && (status === 429 || status >= 500)));
  const out: M2ErrorInfo = {code, message, retryable};
  if(typeof err.currentRevision === 'number' && Number.isFinite(err.currentRevision)) out.currentRevision = err.currentRevision;
  if(status !== undefined) out.status = status;
  if(isPlainObject(err.details)) out.details = err.details;
  return out;
}

export type M2HttpOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export async function postM2Action(
  adapter: ParsedAdapter,
  body: M2ActionBody,
  options: M2HttpOptions = {}
): Promise<M2ActionResponse> {
  const fetched = await guardedFetch(adapter, adapter.actionsUrl, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Accept: 'application/json'},
    body: JSON.stringify(body),
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? ACTION_TIMEOUT_MS,
    fetchImpl: options.fetchImpl
  });
  if('code' in fetched) {
    const retryable = fetched.code === 'network_error' || fetched.code === 'timeout';
    return {
      ok: false,
      error: {
        code: fetched.code === 'cross_origin_redirect' ? 'cross_origin_redirect' : fetched.code,
        message: fetched.message,
        retryable,
        ...(fetched.status !== undefined ? {status: fetched.status} : {})
      },
      ...(fetched.status !== undefined ? {status: fetched.status} : {})
    };
  }
  const response = fetched.response;
  let text = '';
  try {
    text = await response.text();
  } catch (error: any) {
    return {ok: false, status: response.status, error: {code: 'network_error', message: `读取响应失败：${String(error?.message ?? error)}`, retryable: true, status: response.status}};
  }
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if(response.ok) {
    if(isPlainObject(json) && json.ok === true) {
      return {ok: true, status: response.status, ack: json as M2Ack};
    }
    const payloadError = normalizeErrorPayload(json, response.status);
    if(payloadError) return {ok: false, status: response.status, error: payloadError};
    return {
      ok: false,
      status: response.status,
      error: {
        code: 'invalid_response',
        message: '适配器提交响应格式非法（缺少 ok:true）',
        retryable: false,
        status: response.status
      }
    };
  }
  const error = normalizeErrorPayload(json, response.status) ?? errorFromStatus(response.status);
  return {ok: false, status: response.status, error};
}

export async function getM2Snapshot(
  adapter: ParsedAdapter,
  uiId: string,
  options: M2HttpOptions = {}
): Promise<M2SnapshotResponse> {
  let url: string;
  try {
    url = buildAdapterSnapshotUrl(adapter, uiId);
  } catch (error: any) {
    return {ok: false, error: {code: 'unsupported_url', message: String(error?.message ?? error), retryable: false}};
  }
  const fetched = await guardedFetch(adapter, url, {
    method: 'GET',
    headers: {Accept: 'application/json'},
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? SNAPSHOT_TIMEOUT_MS,
    fetchImpl: options.fetchImpl
  });
  if('code' in fetched) {
    return {
      ok: false,
      error: {
        code: fetched.code,
        message: fetched.message,
        retryable: fetched.code === 'network_error' || fetched.code === 'timeout',
        ...(fetched.status !== undefined ? {status: fetched.status} : {})
      },
      ...(fetched.status !== undefined ? {status: fetched.status} : {})
    };
  }
  const response = fetched.response;
  let text = '';
  try {
    text = await response.text();
  } catch (error: any) {
    return {ok: false, status: response.status, error: {code: 'network_error', message: `读取快照失败：${String(error?.message ?? error)}`, retryable: true, status: response.status}};
  }
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if(!response.ok) {
    const error = normalizeErrorPayload(json, response.status) ?? errorFromStatus(response.status);
    return {ok: false, status: response.status, error};
  }
  if(!isPlainObject(json) || json.ok !== true || !isPlainObject(json.ui)) {
    return {ok: false, status: response.status, error: {code: 'invalid_response', message: '快照响应格式非法（缺少 ui 对象）', retryable: false, status: response.status}};
  }
  const uiRaw = json.ui;
  if(typeof uiRaw.revision !== 'number' || !Number.isInteger(uiRaw.revision) || uiRaw.revision < 1 || !Array.isArray(uiRaw.blocks)) {
    return {ok: false, status: response.status, error: {code: 'invalid_response', message: '快照 ui 缺少合法 revision/blocks', retryable: false, status: response.status}};
  }
  // Only the root-level botMessageId is used for action messageId per contract.
  const rawBotMessageId = json.botMessageId;
  let botMessageId: string | null = null;
  if(typeof rawBotMessageId === 'string' && rawBotMessageId.trim()) botMessageId = rawBotMessageId.trim();
  else if(typeof rawBotMessageId === 'number' && Number.isFinite(rawBotMessageId)) botMessageId = String(rawBotMessageId);
  const ui: M2SnapshotUi = {
    ...uiRaw,
    revision: uiRaw.revision,
    blocks: uiRaw.blocks,
    dataModels: isPlainObject(uiRaw.dataModels) ? uiRaw.dataModels : {}
  };
  return {ok: true, status: response.status, raw: json, ui, botMessageId, hasBotMessageId: botMessageId !== null};
}

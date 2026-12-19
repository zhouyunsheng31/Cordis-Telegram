/*
 * Intelligent UI mixed-block message envelope (M1-H / M2 groundwork).
 *
 * Wire form (whole message JSON or ```intelligentui fence):
 * {
 *   "version": "1.0",
 *   "id": "reply-xxx",
 *   "revision": 1,
 *   "blocks": [
 *     {"id":"b1","kind":"markdown","text":"..."},
 *     {"id":"b2","kind":"html","title":"...","fallback":"...","height":360,"html":"<!doctype html>..."},
 *     {"id":"b3","kind":"a2ui","a2ui":{"version":"v1.0","surfaceId":"...","catalogId":"intelligent.ui.v1","messages":[...]}}
 *   ]
 * }
 *
 * `block.a2ui` is the standard single-layer A2UI payload (a nested
 * `{a2ui:{...}}` is tolerated for compatibility). Old `{"a2ui":{...}}` and
 * ```a2ui messages never match this parser. Invalid/missing blocks/format
 * fall back to the original renderer path.
 */

import {isPlainObject} from './pointer';

export const ENVELOPE_LIMITS = Object.freeze({
  maxBlocks: 40,
  maxHtmlChars: 200 * 1024,
  maxBlockTextChars: 200 * 1024,
  maxTitleChars: 160,
  maxFallbackChars: 400,
  maxIdChars: 80
});

export type EnvelopeTrustReason =
  | 'trusted'
  | 'forwarded'
  | 'outgoing'
  | 'unknown-origin'
  | 'teaching'
  | 'disabled-by-message';

export type EnvelopeTrust = {
  trusted: boolean;
  reason: EnvelopeTrustReason;
  label: string;
};

export type EnvelopeMarkdownBlock = {
  id: string;
  kind: 'markdown';
  text: string;
  error?: string;
};

export type EnvelopeHtmlBlock = {
  id: string;
  kind: 'html';
  title: string;
  fallback: string;
  height: number;
  html: string;
  error?: string;
  sourceOnly?: boolean;
};

export type EnvelopeA2uiBlock = {
  id: string;
  kind: 'a2ui';
  a2ui: any;
  title?: string;
  fallback?: string;
  error?: string;
};

export type EnvelopeUnknownBlock = {
  id: string;
  kind: 'unknown';
  originalKind: string;
  title?: string;
  fallback: string;
  text?: string;
  error: string;
};

export type EnvelopeBlock =
  | EnvelopeMarkdownBlock
  | EnvelopeHtmlBlock
  | EnvelopeA2uiBlock
  | EnvelopeUnknownBlock;

export type IntelligentEnvelope = {
  version: string;
  id: string;
  revision: number;
  blocks: EnvelopeBlock[];
  teaching: boolean;
  raw: string;
};

export function truncateText(value: any, max: number): string {
  const text = value === null || value === undefined ? '' : String(value);
  if(text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)) + '…';
}

export function stripIntelligentFence(text: string): string | null {
  if(typeof text !== 'string') return null;
  const trimmed = text.trim();
  const fence = /^```intelligentui[^\n]*\n([\s\S]*?)\n```\s*$/i.exec(trimmed);
  if(fence) return fence[1].trim();
  if(trimmed.startsWith('{')) return trimmed;
  return null;
}

const TEACHING_FENCE_RE = /```(?:html|htm|svg|js|javascript|css)\b/i;

function normalizeBlockId(raw: any, index: number, used: Set<string>): string {
  let base = typeof raw === 'string' && raw.trim() ? raw.trim() : `block-${index + 1}`;
  base = truncateText(base, ENVELOPE_LIMITS.maxIdChars);
  let id = base;
  let suffix = 2;
  while(used.has(id)) {
    id = `${base}~${suffix}`;
    suffix += 1;
  }
  used.add(id);
  return id;
}

function normalizeHeight(value: any): number {
  if(typeof value !== 'number' || !Number.isFinite(value)) return 360;
  return Math.max(80, Math.min(1600, Math.round(value)));
}

function normalizeBlock(input: any, index: number, used: Set<string>): EnvelopeBlock {
  const id = normalizeBlockId(isPlainObject(input) ? input.id : undefined, index, used);
  if(!isPlainObject(input)) {
    return {
      id,
      kind: 'unknown',
      originalKind: '',
      fallback: '无效的块（不是对象）',
      error: '无效块：期望对象'
    };
  }
  const kind = typeof input.kind === 'string' ? input.kind : '';
  if(kind === 'markdown') {
    if(typeof input.text !== 'string') {
      return {id, kind: 'markdown', text: '', error: 'Markdown 块缺少 text 字符串'};
    }
    return {
      id,
      kind: 'markdown',
      text: input.text.length > ENVELOPE_LIMITS.maxBlockTextChars ?
        input.text.slice(0, ENVELOPE_LIMITS.maxBlockTextChars) :
        input.text,
      ...(input.text.length > ENVELOPE_LIMITS.maxBlockTextChars ? {error: 'Markdown 文本超过长度上限，已截断'} : {})
    };
  }
  if(kind === 'html') {
    const title = truncateText(input.title ?? '', ENVELOPE_LIMITS.maxTitleChars);
    const fallback = truncateText(input.fallback ?? input.text ?? '', ENVELOPE_LIMITS.maxFallbackChars);
    const height = normalizeHeight(input.height);
    const sourceOnly = input.sourceOnly === true || input.executable === false || input.mode === 'source';
    const hasInlineHtml = Object.prototype.hasOwnProperty.call(input, 'html') && input.html !== undefined && input.html !== null;
    const hasSource = Object.prototype.hasOwnProperty.call(input, 'source') && input.source !== undefined && input.source !== null;
    // M2 source rules (reserved): inline html and source are mutually
    // exclusive (format error -> degrade this block and show fallback, never
    // pick one); source fetching itself is M2-only and must be same-origin
    // with adapter.baseUrl without forwarding cap/Authorization cross-origin.
    if(hasInlineHtml && hasSource) {
      return {id, kind: 'html', title, fallback, height, html: '', sourceOnly, error: 'HTML 块同时包含内联 html 与 source（格式错误，已降级）'};
    }
    if(hasSource && !hasInlineHtml) {
      return {id, kind: 'html', title, fallback, height, html: '', sourceOnly, error: 'HTML source 拉取属于 M2 能力，M1-H 仅支持内联 html'};
    }
    if(typeof input.html !== 'string' || !input.html.trim()) {
      return {id, kind: 'html', title, fallback, height, html: '', error: 'HTML 块缺少 html 字符串', sourceOnly};
    }
    if(input.html.length > ENVELOPE_LIMITS.maxHtmlChars) {
      return {
        id, kind: 'html', title, fallback, height, sourceOnly,
        html: '',
        error: `HTML 长度超过上限（${input.html.length} > ${ENVELOPE_LIMITS.maxHtmlChars} 字符）`
      };
    }
    return {id, kind: 'html', title, fallback, height, html: input.html, ...(sourceOnly ? {sourceOnly: true} : {})};
  }
  if(kind === 'a2ui') {
    const payload = isPlainObject(input.a2ui) ? input.a2ui : null;
    const title = typeof input.title === 'string' ? truncateText(input.title, ENVELOPE_LIMITS.maxTitleChars) : undefined;
    const fallback = typeof input.fallback === 'string' ? truncateText(input.fallback, ENVELOPE_LIMITS.maxFallbackChars) : undefined;
    if(!payload) {
      return {id, kind: 'a2ui', a2ui: null, title, fallback, error: 'A2UI 块缺少 a2ui 对象'};
    }
    return {id, kind: 'a2ui', a2ui: payload, title, fallback};
  }
  const fallbackRaw = typeof input.fallback === 'string' ? input.fallback :
    (typeof input.text === 'string' ? input.text : '');
  return {
    id,
    kind: 'unknown',
    originalKind: kind,
    title: typeof input.title === 'string' ? truncateText(input.title, ENVELOPE_LIMITS.maxTitleChars) : undefined,
    fallback: truncateText(fallbackRaw, ENVELOPE_LIMITS.maxFallbackChars),
    text: typeof input.text === 'string' ? truncateText(input.text, ENVELOPE_LIMITS.maxFallbackChars) : undefined,
    error: kind ? `未知块类型：${truncateText(kind, 40)}` : '块缺少 kind'
  };
}

/**
 * Parse a whole-message Intelligent UI envelope. Returns null when the message
 * is not an envelope (old A2UI JSON, plain text, malformed JSON, no blocks),
 * so the renderer falls through to the legacy path.
 */
export function parseIntelligentEnvelope(text: string): IntelligentEnvelope | null {
  const raw = stripIntelligentFence(text);
  if(!raw) return null;
  let doc: any;
  try {
    doc = JSON.parse(raw);
  } catch {
    return null;
  }
  if(!isPlainObject(doc)) return null;
  if(!Array.isArray(doc.blocks) || doc.blocks.length === 0) return null;
  // Guard against arbitrary JSON that merely happens to contain a "blocks"
  // field: require the version or at least one block with a string kind.
  const looksLikeEnvelope = typeof doc.version === 'string' ||
    doc.blocks.some((block: any) => isPlainObject(block) && typeof block.kind === 'string');
  if(!looksLikeEnvelope) return null;
  if(isPlainObject(doc.a2ui) && !doc.blocks.some((block: any) => isPlainObject(block))) return null;

  const blocks: EnvelopeBlock[] = [];
  const used = new Set<string>();
  const inputBlocks: any[] = doc.blocks;
  const limit = Math.min(inputBlocks.length, ENVELOPE_LIMITS.maxBlocks);
  for(let i = 0; i < limit; i++) {
    blocks.push(normalizeBlock(inputBlocks[i], i, used));
  }
  if(inputBlocks.length > ENVELOPE_LIMITS.maxBlocks) {
    blocks.push({
      id: normalizeBlockId('__limit__', limit, used),
      kind: 'unknown',
      originalKind: 'blocks-limit',
      fallback: `消息块数量超过上限（${ENVELOPE_LIMITS.maxBlocks}），其余 ${inputBlocks.length - ENVELOPE_LIMITS.maxBlocks} 块已省略`,
      error: 'blocks 数量超过上限'
    });
  }

  const explicitTeaching = doc.teaching === true ||
    blocks.some((block) => block.kind === 'markdown' && TEACHING_FENCE_RE.test(block.text));
  const revision = typeof doc.revision === 'number' && Number.isFinite(doc.revision) ? Math.floor(doc.revision) : 1;
  const version = typeof doc.version === 'string' && doc.version ? doc.version : '1.0';
  const id = typeof doc.id === 'string' && doc.id.trim() ? truncateText(doc.id.trim(), ENVELOPE_LIMITS.maxIdChars) : 'intelligent-ui';

  return {version, id, revision, blocks, teaching: explicitTeaching, raw};
}

function truthyFlag(value: any): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

/**
 * Decide whether an HTML block may auto-execute from the available render
 * context. Only non-outgoing, non-forwarded messages with a known sender and
 * not marked as code teaching are trusted. The client cannot inspect peer
 * metadata to prove the sender is a Bot here; M2 can add that check.
 */
export function classifyHtmlTrust(
  renderContext: any,
  envelope?: IntelligentEnvelope | null,
  block?: EnvelopeHtmlBlock | null
): EnvelopeTrust {
  const message = renderContext?.message;
  const forwarded = truthyFlag(renderContext?.forwarded) ||
    truthyFlag(renderContext?.fwdFrom) ||
    truthyFlag(renderContext?.message?.forwarded) ||
    message?.fwd_from !== undefined && message?.fwd_from !== null ||
    message?.fwdFrom !== undefined && message?.fwdFrom !== null ||
    message?.fwdFromId !== undefined && message?.fwdFromId !== null ||
    message?.fwd_from_id !== undefined && message?.fwd_from_id !== null;
  if(forwarded) {
    return {trusted: false, reason: 'forwarded', label: '转发消息中的 HTML 不会自动运行'};
  }
  const outgoing = truthyFlag(renderContext?.isOut) ||
    truthyFlag(renderContext?.fromMe) ||
    truthyFlag(message?.out) ||
    truthyFlag(message?.pFlags?.out) ||
    truthyFlag(message?.pFlags?.is_outgoing) ||
    truthyFlag(message?.isOut);
  if(outgoing) {
    return {trusted: false, reason: 'outgoing', label: '自己发出的消息中的 HTML 不会自动运行'};
  }
  if(block?.sourceOnly) {
    return {trusted: false, reason: 'teaching', label: '源码展示块不会自动运行'};
  }
  if(renderContext?.htmlAutoRun === false || envelope?.teaching) {
    return {trusted: false, reason: 'teaching', label: '代码教学/源码展示消息中的 HTML 不会自动运行'};
  }
  if(!message) {
    return {trusted: false, reason: 'unknown-origin', label: '无法确认消息来源，HTML 不会自动运行'};
  }
  const fromId = renderContext?.fromId ?? message?.fromId ?? message?.from_id ?? message?.viaBotId ?? message?.via_bot_id;
  if(fromId === undefined || fromId === null || fromId === '') {
    return {trusted: false, reason: 'unknown-origin', label: '无法确认发送者，HTML 不会自动运行'};
  }
  return {trusted: true, reason: 'trusted', label: ''};
}

export function htmlBlockContentKey(block: EnvelopeHtmlBlock, trust: EnvelopeTrust): string {
  return [
    block.id,
    block.title,
    block.fallback,
    String(block.height),
    block.html,
    block.error ?? '',
    String(!!block.sourceOnly),
    trust.trusted ? 'trusted' : `untrusted:${trust.reason}`
  ].join('\u0000');
}

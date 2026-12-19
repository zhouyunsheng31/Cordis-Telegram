/*
 * DOM renderer for the Intelligent UI mixed-block message envelope.
 *
 * M1-H layer: markdown / inline HTML sandbox / legacy a2ui blocks, stable
 * block ids, iframe preservation across revisions.
 *
 * M2 layer (envelope.adapter present):
 * - Bootstrap GET /v1/ui/{uiId} snapshot (retry once when root-level
 *   botMessageId is missing; never guess messageId from local mid).
 * - Source blocks (html/a2ui) fetch through the adapter with same-origin cap,
 *   sha256/bytes/mime verification, 1 MiB cap and sha256 cache.
 * - A2UI actions and confirmed HTML twebSubmit POST /v1/actions with the exact
 *   12-field body and action messageId = snapshot root botMessageId.
 * - SSE fetch+ReadableStream updates (updateDataModel/updateBlocks/resync)
 *   with monotonic document revision, committed dataModels overlay preserving
 *   local dirty drafts/focus, and block/source reuse.
 * - No adapter => exact M0/M1/M1-H legacy behavior (actions.sendText).
 */

import type {A2UIActionPayload, A2UIHostActionPayload} from '../../events';
import type {MessageRenderContext} from '../../types';
import {createSubmissionId, type StructuredSubmission} from './stateStore';
import {A2UISurface} from './surface';
import {getCatalogDefinition} from './catalog';
import {
  cloneJson,
  getByPointer,
  isPlainObject,
  parseA2UIObject,
  setByPointer,
  unescapePointer
} from './protocol';
import {
  classifyHtmlTrust,
  normalizeM2Blocks,
  truncateText,
  type EnvelopeA2uiBlock,
  type EnvelopeBlock,
  type EnvelopeHtmlBlock,
  type EnvelopeMarkdownBlock,
  type EnvelopeTrust,
  type EnvelopeUnknownBlock,
  type IntelligentEnvelope
} from './envelope';
import {HtmlBlockView, type HtmlBlockDiagnostic} from './htmlBlock';
import {renderMarkdownToFragment} from '../markdown/renderMarkdown';
import {M2SseClient, type SseEvent} from './m2Sse';
import {fetchVerifiedSource, type SourceCache} from './m2Source';
import type {ParsedAdapter} from './m2Adapter';
import {
  buildM2ActionBody,
  deriveLocalIdentity,
  getM2Snapshot,
  postM2Action,
  type M2ActionBody,
  type M2ErrorInfo,
  type M2SnapshotFailure,
  type M2SnapshotSuccess,
  type M2SnapshotUi
} from './m2Client';

export type EnvelopeHooks = {
  onSurfaceCreated?: (surface: A2UISurface, renderContext: MessageRenderContext) => void;
  onSurfaceDisposed?: (surface: A2UISurface) => void;
  onAction?: (payload: A2UIActionPayload, renderContext: MessageRenderContext) => void;
  onSubmission?: (submission: StructuredSubmission, renderContext: MessageRenderContext) => void;
  onHostAction?: (payload: A2UIHostActionPayload, renderContext: MessageRenderContext) => void;
  onIntelligentAction?: (payload: Record<string, any>, renderContext: MessageRenderContext) => void;
  /** account identity hook (app.account.getMyId) for M2 action body. */
  getAccountId?: () => any;
};

export type EnvelopeDiagnostic = {
  kind: string;
  message: string;
  blockId?: string;
  expr?: string;
  detail?: any;
  at: number;
};

export type EnvelopeControllerOptions = {
  sendActionAsMessage?: boolean;
  trustedHtmlBotIds?: readonly (string | number)[];
  sourceCache?: SourceCache;
  fetchImpl?: typeof fetch;
  fetchTimeoutMs?: number;
  sseReconnectBaseMs?: number;
  sseReconnectMaxMs?: number;
};

export type EnvelopeControllerHandle = {
  node: HTMLElement;
  update: (renderContext: MessageRenderContext, next: IntelligentEnvelope) => boolean;
  dispose: () => void;
  getDiagnostics: () => EnvelopeDiagnostic[];
  getCurrentEnvelope: () => IntelligentEnvelope;
  getDocumentRevision: () => number;
  getServerBotMessageId: () => string | null;
  getConnectionState: () => string;
  getDataModels: () => Record<string, any>;
  syncSnapshot: (reason?: string) => Promise<boolean>;
};

const MAX_ENVELOPE_DIAGNOSTICS = 80;

export function baseMessageIdOf(renderContext: any): string {
  if(typeof renderContext?.messageId === 'string' && renderContext.messageId) return renderContext.messageId;
  const peerId = renderContext?.peerId ?? renderContext?.message?.peerId;
  const mid = renderContext?.mid ?? renderContext?.message?.mid;
  if(peerId !== undefined && mid !== undefined) return `${peerId}:${mid}`;
  return 'message';
}

function formatA2UIActionText(payload: {surfaceId: string; name: string; context?: any}): string {
  let context = '';
  try {
    context = JSON.stringify(payload.context ?? {});
  } catch {
    context = '{}';
  }
  return `[A2UI:${payload.surfaceId}] ${payload.name} ${context}`;
}

function createEl(tag: string, className?: string): HTMLElement {
  const node = document.createElement(tag);
  if(className) node.className = className;
  return node;
}

function errorCard(message: string): HTMLElement {
  const node = createEl('div', 'a2ui-error iui-block__error');
  node.setAttribute('role', 'alert');
  node.dataset.role = 'block-error';
  const mark = document.createElement('span');
  mark.textContent = '⚠';
  const text = document.createElement('span');
  text.textContent = message;
  node.append(mark, text);
  return node;
}

function stableStringify(value: any): string {
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return String(value);
  }
}

function applyOpsToObject(base: any, ops: any[]): {ok: boolean; value: any; error?: string} {
  if(!Array.isArray(ops)) return {ok: false, value: base, error: 'ops 不是数组'};
  const next = cloneJson(isPlainObject(base) ? base : {});
  let applied = 0;
  for(const op of ops) {
    if(!isPlainObject(op) || typeof op.path !== 'string' || !op.path.startsWith('/') || !Object.prototype.hasOwnProperty.call(op, 'value')) {
      return {ok: false, value: base, error: 'op 缺少合法 path/value'};
    }
    const segments = op.path.slice(1).split('/').map(unescapePointer);
    if(segments.some((segment) => segment === '__proto__' || segment === 'constructor' || segment === 'prototype')) {
      return {ok: false, value: base, error: `不安全 JSON Pointer：${op.path}`};
    }
    setByPointer(next, op.path, cloneJson(op.value));
    applied += 1;
  }
  return {ok: applied > 0, value: next};
}

const A2UI_PAYLOAD_KEYS = ['version', 'surfaceId', 'catalogId', 'messages'];
const A2UI_MESSAGE_KINDS = ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'];

/** Defensive M2 A2UI payload shape check (single-layer or single legacy wrapper). */
function validateM2A2uiPayload(raw: any, blockSurfaceId?: string, blockCatalogId?: string): string | null {
  if(!isPlainObject(raw)) return 'A2UI payload 必须是 JSON 对象';
  let payload = raw;
  if(Object.prototype.hasOwnProperty.call(raw, 'a2ui')) {
    const outerKeys = Object.keys(raw);
    if(outerKeys.length !== 1) return 'A2UI payload 只允许单层或单一 a2ui 兼容包装，不能混入其他键';
    if(!isPlainObject(raw.a2ui)) return 'A2UI payload.a2ui 必须是对象';
    if(Object.prototype.hasOwnProperty.call(raw.a2ui, 'a2ui')) return 'A2UI payload 不支持双重 a2ui 包装';
    payload = raw.a2ui;
  }
  for(const key of Object.keys(payload)) {
    if(!A2UI_PAYLOAD_KEYS.includes(key)) return `A2UI payload 含不支持的顶层键 ${key}`;
  }
  if(typeof payload.version !== 'string' || !payload.version) return 'A2UI payload 缺少 version';
  if(typeof payload.surfaceId !== 'string' || !payload.surfaceId) return 'A2UI payload 缺少 surfaceId';
  if(payload.catalogId !== undefined && (typeof payload.catalogId !== 'string' || !payload.catalogId)) return 'A2UI payload catalogId 非法';
  if(!Array.isArray(payload.messages) || payload.messages.length === 0) return 'A2UI payload 缺少 messages';
  let createSurface: any = null;
  for(let i = 0; i < payload.messages.length; i++) {
    const message = payload.messages[i];
    if(!isPlainObject(message)) return `A2UI messages[${i}] 必须是对象`;
    const keys = Object.keys(message);
    if(keys.length !== 1 || !A2UI_MESSAGE_KINDS.includes(keys[0])) return `A2UI messages[${i}] 必须恰含一个受支持的键`;
    const kind = keys[0];
    const body = message[kind];
    if(!isPlainObject(body)) return `A2UI messages[${i}].${kind} 必须是对象`;
    if(kind === 'createSurface') {
      if(typeof body.surfaceId !== 'string' || !body.surfaceId) return 'A2UI createSurface 缺少 surfaceId';
      if(body.surfaceId !== payload.surfaceId) return 'A2UI createSurface.surfaceId 与 payload.surfaceId 不一致';
      if(typeof body.catalogId !== 'string' || !body.catalogId) return 'A2UI createSurface 缺少 catalogId';
      if(body.dataModel !== undefined && !isPlainObject(body.dataModel)) return 'A2UI createSurface.dataModel 必须是对象';
      if(!Array.isArray(body.components) || body.components.length === 0) return 'A2UI createSurface.components 不能为空';
      if(!createSurface) createSurface = body;
    } else {
      if(typeof body.surfaceId !== 'string' || !body.surfaceId) return `A2UI ${kind} 缺少 surfaceId`;
    }
  }
  if(!createSurface) return 'A2UI payload 缺少 createSurface 消息';
  const effectiveCatalog = payload.catalogId ?? createSurface.catalogId;
  if(payload.catalogId !== undefined && payload.catalogId !== createSurface.catalogId) return 'A2UI payload catalogId 与 createSurface.catalogId 不一致';
  if(blockSurfaceId && payload.surfaceId !== blockSurfaceId) return `A2UI payload surfaceId(${payload.surfaceId}) 与 block.surfaceId(${blockSurfaceId}) 不一致`;
  if(blockCatalogId && effectiveCatalog !== blockCatalogId) return `A2UI payload catalogId(${effectiveCatalog}) 与 block.catalogId(${blockCatalogId}) 不一致`;
  return null;
}

export class EnvelopeController {
  readonly node: HTMLElement;
  private entries = new Map<string, BlockEntry>();
  private currentContext: MessageRenderContext;
  private envelope: IntelligentEnvelope;
  private hooks: EnvelopeHooks;
  private diagnostics: EnvelopeDiagnostic[] = [];
  private diagnosticKeys = new Set<string>();
  private disposed = false;
  private sendActionAsMessage: boolean;
  private trustedHtmlBotIds?: readonly (string | number)[];
  private options: EnvelopeControllerOptions;
  private sourceCache: SourceCache;
  private dataModels: Record<string, any> = {};
  private documentRevision: number;
  private envelopeHash = '';
  private serverBotMessageId: string | null = null;
  private bindingError: string | null = null;
  private connectionState: 'unknown' | 'ok' | 'expired' | 'error' = 'unknown';
  private bootstrapState: 'idle' | 'loading' | 'done' | 'failed' = 'idle';
  private bootstrapPromise: Promise<void>;
  private bootstrapResolve!: () => void;
  private bootstrapped = false;
  private lifetimeAbort: AbortController = new AbortController();
  private sseClient: M2SseClient | null = null;
  private sseAdapterKey = '';
  private m2Inflight = new Map<string, Promise<void>>();
  private m2RetryByBlock = new Map<string, {body: M2ActionBody; submissionId: string; snapshot: any; surface: A2UISurface | null}>();
  private m2RetryInflight = new Set<string>();
  private bannerEl: HTMLElement | null = null;

  constructor(renderContext: MessageRenderContext, envelope: IntelligentEnvelope, hooks: EnvelopeHooks, options: EnvelopeControllerOptions = {}) {
    this.currentContext = renderContext;
    this.envelope = envelope;
    this.hooks = hooks;
    this.options = options;
    this.sendActionAsMessage = options.sendActionAsMessage !== false;
    this.trustedHtmlBotIds = options.trustedHtmlBotIds;
    this.sourceCache = options.sourceCache ?? new Map();
    this.documentRevision = envelope.revision;
    this.envelopeHash = this.computeEnvelopeHash(envelope);
    this.node = createEl('div', 'intelligent-ui-envelope');
    this.node.dataset.envelopeId = envelope.id;
    this.node.dataset.envelopeRevision = String(envelope.revision);
    this.node.dataset.envelopeVersion = envelope.version;
    this.node.dataset.m2 = envelope.m2 ? '1' : '0';
    this.bootstrapPromise = new Promise<void>((resolve) => {
      this.bootstrapResolve = resolve;
    });
    this.reconcile(envelope, renderContext);
    if(envelope.m2) {
      if(envelope.adapterError) {
        this.recordDiagnostic({kind: 'm2-adapter', message: `adapter 无效：${envelope.adapterError}`});
      }
      if(envelope.adapter) {
        void this.bootstrapM2();
      } else {
        this.bootstrapState = 'failed';
        this.bootstrapped = true;
        if(envelope.adapterError) {
          this.setConnectionBanner('error', `适配器配置无效：${envelope.adapterError}`);
        } else {
          this.setConnectionBanner('error', 'M2 消息缺少有效 adapter，交互块仅降级显示');
        }
        this.bootstrapResolve();
      }
    } else {
      this.bootstrapState = 'done';
      this.bootstrapped = true;
      this.bootstrapResolve();
    }
  }

  getDiagnostics(): EnvelopeDiagnostic[] {
    return this.diagnostics.map((entry) => ({...entry}));
  }

  getCurrentEnvelope(): IntelligentEnvelope {
    return this.envelope;
  }

  getDocumentRevision(): number {
    return this.documentRevision;
  }

  getServerBotMessageId(): string | null {
    return this.serverBotMessageId;
  }

  getConnectionState(): string {
    return this.connectionState;
  }

  getDataModels(): Record<string, any> {
    return cloneJson(this.dataModels);
  }

  getSourceCache(): SourceCache {
    return this.sourceCache;
  }

  getFetchImpl(): typeof fetch | undefined {
    return this.options.fetchImpl;
  }

  getFetchTimeoutMs(): number | undefined {
    return this.options.fetchTimeoutMs;
  }

  getAdapter(): ParsedAdapter | null {
    return this.envelope.adapter ?? null;
  }

  hasUsableAdapter(): boolean {
    return this.envelope.m2 && !!this.envelope.adapter && this.connectionState !== 'expired';
  }

  isM2(): boolean {
    return this.envelope.m2;
  }

  getContext(): MessageRenderContext {
    return this.currentContext;
  }

  getHooks(): EnvelopeHooks {
    return this.hooks;
  }

  getSendActionAsMessage(): boolean {
    return this.sendActionAsMessage;
  }

  getTrustedHtmlBotIds(): readonly (string | number)[] | undefined {
    return this.trustedHtmlBotIds;
  }

  waitForBootstrap(): Promise<void> {
    return this.bootstrapPromise;
  }

  getServerDataModel(blockId: string): any | undefined {
    return Object.prototype.hasOwnProperty.call(this.dataModels, blockId) ? this.dataModels[blockId] : undefined;
  }

  getSurfaceScope(renderContext: MessageRenderContext): any | undefined {
    if(!this.envelope.m2 || !this.envelope.adapter) return undefined;
    const identity = deriveLocalIdentity(renderContext, this.hooks.getAccountId);
    return {
      accountId: identity.accountId,
      botId: identity.botId,
      peerId: renderContext.peerId ?? renderContext.message?.peerId,
      mid: renderContext.mid ?? renderContext.message?.mid,
      messageId: baseMessageIdOf(renderContext)
    };
  }

  recordDiagnostic(diagnostic: {kind: string; message: string; blockId?: string; expr?: string; detail?: any}): void {
    const key = `${diagnostic.kind}|${diagnostic.blockId ?? ''}|${diagnostic.expr ?? ''}|${diagnostic.message}`;
    if(this.diagnosticKeys.has(key)) return;
    this.diagnosticKeys.add(key);
    if(this.diagnostics.length >= MAX_ENVELOPE_DIAGNOSTICS) return;
    this.diagnostics.push({
      kind: String(diagnostic.kind),
      message: String(diagnostic.message),
      blockId: diagnostic.blockId,
      expr: diagnostic.expr,
      detail: diagnostic.detail,
      at: Date.now()
    });
    this.node.dataset.diagnosticCount = String(this.diagnostics.length);
  }

  private computeEnvelopeHash(envelope: IntelligentEnvelope): string {
    try {
      return JSON.stringify(envelope.blocks.map((block) => {
        if(block.kind === 'html') return {id: block.id, kind: block.kind, fallback: block.fallback, summary: block.summary, title: block.title, html: block.html, source: block.source, error: block.error};
        if(block.kind === 'a2ui') return {id: block.id, kind: block.kind, fallback: block.fallback, surfaceId: block.surfaceId, catalogId: block.catalogId, a2ui: block.a2ui, source: block.source, error: block.error};
        if(block.kind === 'markdown') return {id: block.id, kind: block.kind, text: block.text, fallback: block.fallback, error: block.error};
        return block;
      })) + '|' + envelope.fallback;
    } catch {
      return envelope.raw;
    }
  }

  private updateEnvelopeAttrs(): void {
    this.node.dataset.envelopeId = this.envelope.id;
    this.node.dataset.envelopeRevision = String(this.documentRevision);
    this.node.dataset.envelopeVersion = this.envelope.version;
    this.node.dataset.m2 = this.envelope.m2 ? '1' : '0';
    this.node.dataset.blockCount = String(this.envelope.blocks.length);
    this.node.dataset.diagnosticCount = String(this.diagnostics.length);
  }

  update(renderContext: MessageRenderContext, next: IntelligentEnvelope): boolean {
    if(this.disposed) return false;
    if(next.id !== this.envelope.id) return false;
    this.currentContext = renderContext;
    const previousHash = this.envelopeHash;
    const nextHash = this.computeEnvelopeHash(next);
    if(next.revision < this.documentRevision) {
      return true;
    }
    if(next.revision === this.documentRevision) {
      if(nextHash === previousHash) {
        this.currentContext = renderContext;
        return true;
      }
      if(this.envelope.m2 && this.envelope.adapter) {
        // M2: same revision but different effective blocks -> snapshot resync.
        this.recordDiagnostic({kind: 'm2-revision', message: `同 revision(${next.revision}) 内容哈希不一致，触发快照校正`});
        void this.syncSnapshot('hash-conflict');
        return true;
      }
      // Legacy M1-H (no adapter): same-revision content changes still merge in place.
    }
    const adapterBefore = this.envelope.adapter?.key ?? '';
    const wasM2 = this.envelope.m2;
    const previousRevision = this.documentRevision;
    this.envelope = next;
    this.documentRevision = next.revision;
    this.envelopeHash = nextHash;
    const adapterChanged = (next.adapter?.key ?? '') !== adapterBefore;
    if(adapterChanged) this.stopSse();
    this.reconcile(next, renderContext);
    this.updateEnvelopeAttrs();
    if(next.m2 && next.adapter) {
      if(adapterChanged) {
        this.sseAdapterKey = '';
        if(this.bootstrapped && this.connectionState !== 'expired') this.startSse();
      }
      if(this.bootstrapped && next.revision > previousRevision) {
        // Telegram edit is the full-document channel; refresh snapshot in the
        // background for authoritative dataModels/botMessageId without
        // rolling back the just-rendered envelope.
        void this.syncSnapshot('message-edit');
      }
    }
    if(!next.m2 && wasM2) {
      this.stopSse();
    }
    return true;
  }

  private reconcile(envelope: IntelligentEnvelope, renderContext: MessageRenderContext): void {
    const desiredNodes: HTMLElement[] = [];
    const seen = new Set<string>();
    for(let index = 0; index < envelope.blocks.length; index++) {
      const block = envelope.blocks[index];
      seen.add(block.id);
      let entry = this.entries.get(block.id);
      if(entry && entry.kind !== block.kind) {
        this.disposeEntry(entry);
        this.entries.delete(block.id);
        entry = undefined;
      }
      if(!entry) {
        entry = this.createEntry(block, renderContext);
        this.entries.set(block.id, entry);
      }
      entry.update(block, renderContext, envelope);
      entry.wrapper.dataset.blockIndex = String(index);
      desiredNodes.push(entry.wrapper);
    }
    for(const [id, entry] of [...this.entries]) {
      if(!seen.has(id)) {
        this.disposeEntry(entry);
        this.entries.delete(id);
        this.m2RetryByBlock.delete(id);
      }
    }
    // Remove stale block nodes only (banner/status live outside block list).
    const desiredSet = new Set<Node>(desiredNodes);
    for(const child of [...this.node.children]) {
      if(child.classList.contains('iui-block') && !desiredSet.has(child)) child.remove();
    }
    desiredNodes.forEach((wrapper, index) => {
      const current = this.node.children[index] ?? null;
      if(current !== wrapper) this.node.insertBefore(wrapper, current);
    });
  }

  private disposeEntry(entry: BlockEntry): void {
    try {
      entry.dispose();
    } catch {}
  }

  private createEntry(block: EnvelopeBlock, renderContext: MessageRenderContext): BlockEntry {
    const wrapper = createEl('div', `iui-block iui-block--${block.kind}`);
    wrapper.dataset.blockId = block.id;
    wrapper.dataset.blockKind = block.kind;
    if(block.kind === 'markdown') return new MarkdownEntry(wrapper, this, block as EnvelopeMarkdownBlock);
    if(block.kind === 'html') return new HtmlEntry(wrapper, this, block as EnvelopeHtmlBlock, renderContext);
    if(block.kind === 'a2ui') return new A2uiEntry(wrapper, this, block as EnvelopeA2uiBlock, renderContext);
    return new UnknownEntry(wrapper, block as EnvelopeUnknownBlock);
  }

  emitIntelligentAction(payload: Record<string, any>, renderContext: MessageRenderContext): void {
    if(this.hooks.onIntelligentAction) {
      this.hooks.onIntelligentAction(payload, renderContext);
      return;
    }
    try {
      renderContext?.actions?.emit?.('tweb/intelligent-ui-action', payload);
    } catch {}
  }

  /* ----------------------------- M2 bootstrap / snapshot ----------------------------- */

  private async fetchSnapshotOnce(adapter: ParsedAdapter): Promise<M2SnapshotSuccess | M2SnapshotFailure> {
    return await getM2Snapshot(adapter, this.envelope.id, {
      signal: this.lifetimeAbort.signal,
      timeoutMs: this.options.fetchTimeoutMs,
      fetchImpl: this.options.fetchImpl
    });
  }

  private async bootstrapM2(): Promise<void> {
    this.bootstrapState = 'loading';
    try {
      const adapter = this.getAdapter();
      if(!adapter) {
        this.bootstrapState = 'failed';
        this.bootstrapResolve();
        return;
      }
      let snapshot = await this.fetchSnapshotOnce(adapter);
      if(this.disposed) return;
      if(!('error' in snapshot) && !snapshot.hasBotMessageId) {
        this.recordDiagnostic({kind: 'm2-snapshot', message: '首次快照缺少根级 botMessageId，重新刷新一次'});
        const retry = await this.fetchSnapshotOnce(adapter);
        if(this.disposed) return;
        if(!('error' in retry)) snapshot = retry;
      }
      if('error' in snapshot) {
        this.handleM2Failure(snapshot.error, 'snapshot-bootstrap');
        this.bootstrapState = 'failed';
        return;
      }
      this.connectionState = 'ok';
      this.applyBotMessageIdFromSnapshot(snapshot);
      this.applySnapshotUi(snapshot.ui, snapshot.raw);
      this.bootstrapState = 'done';
      this.bootstrapped = true;
      this.clearBannerIf(['error']);
      this.startSse();
    } catch (error: any) {
      if(!this.disposed) {
        this.recordDiagnostic({kind: 'm2-snapshot', message: `快照初始化异常：${String(error?.message ?? error)}`});
        this.setConnectionBanner('error', `快照初始化失败：${String(error?.message ?? error)}`, {retry: () => void this.retryBindingAndSnapshot()});
        this.bootstrapState = 'failed';
      }
    } finally {
      this.bootstrapped = true;
      this.bootstrapResolve();
    }
  }

  private applyBotMessageIdFromSnapshot(snapshot: M2SnapshotSuccess): void {
    if(snapshot.hasBotMessageId && snapshot.botMessageId) {
      this.serverBotMessageId = snapshot.botMessageId;
      this.bindingError = null;
      this.clearBannerIf(['binding-missing']);
      this.node.dataset.botMessageId = snapshot.botMessageId;
    } else {
      this.serverBotMessageId = null;
      this.bindingError = '无法取得服务端消息绑定，请重试/刷新';
      this.setConnectionBanner('binding-missing', this.bindingError, {retry: () => void this.retryBindingAndSnapshot()});
    }
  }

  private applySnapshotUi(ui: M2SnapshotUi, raw?: any): boolean {
    if(this.disposed) return false;
    if(ui.id && ui.id !== this.envelope.id) {
      this.recordDiagnostic({kind: 'm2-snapshot', message: `快照 uiId(${ui.id}) 与当前消息(${this.envelope.id})不一致，已忽略`});
      return false;
    }
    if(ui.revision < this.documentRevision) {
      this.recordDiagnostic({kind: 'm2-snapshot', message: `快照 revision(${ui.revision}) 旧于当前(${this.documentRevision})，保留较新状态`});
      return false;
    }
    const adapter = this.getAdapter();
    const blocks = normalizeM2Blocks(ui.blocks, adapter);
    if(!blocks) {
      this.recordDiagnostic({kind: 'm2-snapshot', message: '快照 blocks 不符合 M2 契约，已忽略'});
      return false;
    }
    const nextEnvelope: IntelligentEnvelope = {
      ...this.envelope,
      revision: ui.revision,
      blocks,
      fallback: typeof ui.fallback === 'string' ? truncateText(ui.fallback, 400) : this.envelope.fallback,
      raw: typeof raw === 'string' ? raw : JSON.stringify(ui)
    };
    this.dataModels = isPlainObject(ui.dataModels) ? cloneJson(ui.dataModels) : {};
    this.documentRevision = ui.revision;
    this.envelope = nextEnvelope;
    this.envelopeHash = this.computeEnvelopeHash(nextEnvelope);
    this.reconcile(nextEnvelope, this.currentContext);
    this.updateEnvelopeAttrs();
    return true;
  }

  async syncSnapshot(reason = 'manual'): Promise<boolean> {
    if(this.disposed || !this.envelope.m2 || !this.envelope.adapter) return false;
    if(this.connectionState === 'expired') return false;
    const adapter = this.getAdapter();
    if(!adapter) return false;
    this.connectionState = 'ok';
    const snapshot = await this.fetchSnapshotOnce(adapter);
    if(this.disposed) return false;
    if('error' in snapshot) {
      if(reason === 'message-edit' || reason === 'hash-conflict') {
        this.recordDiagnostic({kind: 'm2-snapshot', message: `快照同步失败(${reason})：${snapshot.error.message}`});
      } else {
        this.handleM2Failure(snapshot.error, 'snapshot-sync');
      }
      return false;
    }
    this.applyBotMessageIdFromSnapshot(snapshot);
    const applied = this.applySnapshotUi(snapshot.ui, snapshot.raw);
    if(this.getConnectionState() !== 'expired') {
      if(!this.sseClient && this.sseAdapterKey !== (this.envelope.adapter?.key ?? '')) this.startSse();
    }
    if(applied) {
      this.clearBannerIf(['error', 'binding-missing']);
    }
    return applied;
  }

  private async retryBindingAndSnapshot(): Promise<void> {
    if(this.disposed || !this.envelope.adapter) return;
    const snapshot = await this.fetchSnapshotOnce(this.envelope.adapter);
    if(this.disposed) return;
    if('error' in snapshot) {
      this.handleM2Failure(snapshot.error, 'snapshot-retry');
      return;
    }
    this.connectionState = 'ok';
    this.applyBotMessageIdFromSnapshot(snapshot);
    this.applySnapshotUi(snapshot.ui, snapshot.raw);
    if(this.getConnectionState() !== 'expired' && !this.sseClient) this.startSse();
  }

  private handleM2Failure(error: M2ErrorInfo, context: string): void {
    this.recordDiagnostic({kind: 'm2-error', message: `${context}: ${error.code} ${error.message}`, detail: {code: error.code, status: error.status, currentRevision: error.currentRevision}});
    if(error.code === 'unauthorized' || error.status === 401) {
      this.connectionState = 'expired';
      this.stopSse();
      this.setConnectionBanner('expired', '界面连接已过期/失效，请重新打开最新消息或等待新的编辑', {includeFallback: true});
      return;
    }
    if(context.startsWith('snapshot') || context === 'snapshot-retry') {
      this.setConnectionBanner('error', `快照加载失败：${error.message}`, {retry: () => void this.retryBindingAndSnapshot()});
    }
  }

  /* ----------------------------- M2 SSE ----------------------------- */

  private startSse(): void {
    if(this.disposed || !this.envelope.m2 || !this.envelope.adapter || this.connectionState === 'expired') return;
    const adapter = this.envelope.adapter;
    if(!adapter.sseEnabled) return;
    if(this.sseClient && this.sseAdapterKey === adapter.key) return;
    this.stopSse();
    this.sseAdapterKey = adapter.key;
    this.sseClient = new M2SseClient({
      adapter,
      uiId: this.envelope.id,
      getRevision: () => this.documentRevision,
      fetchImpl: this.options.fetchImpl,
      reconnectBaseMs: this.options.sseReconnectBaseMs,
      reconnectMaxMs: this.options.sseReconnectMaxMs,
      onDiagnostic: (message) => this.recordDiagnostic({kind: 'm2-sse', message}),
      onEvent: (event, data) => this.handleSseEvent(event, data),
      onUnauthorized: (status, message) => {
        this.handleM2Failure({code: 'unauthorized', message: message || 'unauthorized', retryable: false, status}, 'sse');
      },
      onError: (error) => {
        if(error.code !== 'network_error' && error.code !== 'aborted') {
          this.recordDiagnostic({kind: 'm2-sse', message: `${error.code}: ${error.message}`});
        }
      }
    });
    this.sseClient.start();
  }

  private stopSse(): void {
    if(this.sseClient) {
      try { this.sseClient.stop(); } catch {}
      this.sseClient = null;
    }
    this.sseAdapterKey = '';
  }

  private handleSseEvent(event: SseEvent, parsedData: any): void {
    if(this.disposed || !this.envelope.m2) return;
    if(event.event === 'resync') {
      this.recordDiagnostic({kind: 'm2-sse', message: `SSE resync（revision=${parsedData?.revision ?? '?'}），GET 快照`});
      void this.syncSnapshot('sse-resync');
      return;
    }
    if(!isPlainObject(parsedData)) {
      this.recordDiagnostic({kind: 'm2-sse', message: `SSE ${event.event} data 不是 JSON 对象`});
      return;
    }
    if(parsedData.uiId && parsedData.uiId !== this.envelope.id) {
      this.recordDiagnostic({kind: 'm2-sse', message: `SSE uiId 不匹配：${parsedData.uiId}`});
      return;
    }
    let kind = event.event;
    if((!kind || kind === 'message') && typeof parsedData.type === 'string') kind = parsedData.type;
    let revision: number | null = null;
    if(typeof parsedData.revision === 'number' && Number.isInteger(parsedData.revision) && parsedData.revision >= 1) {
      revision = parsedData.revision;
    } else if(typeof event.id === 'string' && /^\d+$/.test(event.id)) {
      revision = Number(event.id);
    }
    if(revision === null) {
      this.recordDiagnostic({kind: 'm2-sse', message: `SSE ${kind} 缺少合法 revision`});
      return;
    }
    if(revision <= this.documentRevision) return;
    if(kind === 'updateDataModel') this.applySseDataModel(parsedData, revision);
    else if(kind === 'updateBlocks') this.applySseBlocks(parsedData, revision);
    else this.recordDiagnostic({kind: 'm2-sse', message: `未知 SSE 事件：${event.event}`});
  }

  private resolveA2uiEntry(blockId: any, surfaceId: any): A2uiEntry | null {
    if(typeof blockId === 'string' && blockId) {
      const entry = this.entries.get(blockId);
      if(!entry || entry.kind !== 'a2ui') return null;
      if(typeof surfaceId === 'string' && surfaceId) {
        const entrySurface = (entry as A2uiEntry).getDeclaredSurfaceId();
        if(entrySurface && entrySurface !== surfaceId) return null;
      }
      return entry as A2uiEntry;
    }
    if(typeof surfaceId === 'string' && surfaceId) {
      const matches = [...this.entries.values()].filter((entry) => entry.kind === 'a2ui' && (entry as A2uiEntry).getDeclaredSurfaceId() === surfaceId);
      if(matches.length === 1) return matches[0] as A2uiEntry;
    }
    return null;
  }

  private applySseDataModel(data: any, revision: number): void {
    const entry = this.resolveA2uiEntry(data.blockId, data.surfaceId);
    if(!entry) {
      this.recordDiagnostic({kind: 'm2-sse', message: `updateDataModel 目标块不存在或 surfaceId 不匹配：${String(data.blockId)}/${String(data.surfaceId)}`});
      return;
    }
    const blockId = entry.blockId;
    const base = Object.prototype.hasOwnProperty.call(this.dataModels, blockId) ?
      this.dataModels[blockId] :
      (entry.getSurface()?.baseDataModel ?? {});
    let nextModel: any;
    if(Array.isArray(data.ops)) {
      const applied = applyOpsToObject(base, data.ops);
      if(!applied.ok) {
        this.recordDiagnostic({kind: 'm2-sse', message: `updateDataModel ops 无效：${applied.error ?? '空 ops'}`});
        return;
      }
      nextModel = applied.value;
    } else if(isPlainObject(data.dataModel)) {
      nextModel = cloneJson(data.dataModel);
    } else {
      this.recordDiagnostic({kind: 'm2-sse', message: 'updateDataModel 缺少 ops/dataModel'});
      return;
    }
    this.dataModels[blockId] = cloneJson(nextModel);
    this.documentRevision = revision;
    if(typeof data.fallback === 'string') {
      this.envelope = {...this.envelope, revision, fallback: truncateText(data.fallback, 400)};
    } else {
      this.envelope = {...this.envelope, revision};
    }
    this.updateEnvelopeAttrs();
    entry.applyServerDataModel(nextModel);
  }

  private applySseBlocks(data: any, revision: number): void {
    if(!Array.isArray(data.blocks)) {
      this.recordDiagnostic({kind: 'm2-sse', message: 'updateBlocks 缺少 blocks 数组'});
      return;
    }
    const blocks = normalizeM2Blocks(data.blocks, this.getAdapter());
    if(!blocks) {
      this.recordDiagnostic({kind: 'm2-sse', message: 'updateBlocks blocks 不符合 M2 契约，已忽略'});
      return;
    }
    if(isPlainObject(data.dataModels)) this.dataModels = cloneJson(data.dataModels);
    const fallback = typeof data.fallback === 'string' ? truncateText(data.fallback, 400) : this.envelope.fallback;
    const nextEnvelope: IntelligentEnvelope = {...this.envelope, revision, blocks, fallback};
    this.documentRevision = revision;
    this.envelope = nextEnvelope;
    this.envelopeHash = this.computeEnvelopeHash(nextEnvelope);
    this.reconcile(nextEnvelope, this.currentContext);
    this.updateEnvelopeAttrs();
  }

  /* ----------------------------- M2 actions ----------------------------- */

  handleSurfaceAction(blockId: string, surface: A2UISurface, eventName: string, context: any, meta: Record<string, any>): boolean {
    if(!this.envelope.m2) return false;
    const submission = meta?.submission as StructuredSubmission | undefined;
    const submissionId = submission?.submissionId ?? createSubmissionId();
    const values = isPlainObject(context) ? context : {value: context};
    const snapshot = submission?.snapshot !== undefined ? cloneJson(submission.snapshot) : cloneJson(surface.dataModel);
    void this.submitM2Action({
      blockId,
      surfaceId: surface.surfaceId,
      event: eventName,
      values,
      snapshot,
      submissionId,
      surface
    });
    return true;
  }

  handleHtmlAdapterSubmit(blockId: string, data: any): boolean {
    if(!this.envelope.m2) return false;
    const block = this.envelope.blocks.find((entry) => entry.id === blockId);
    if(block && block.kind === 'html') {
      const events = block.bridge?.events;
      if(!Array.isArray(events) || !events.includes('submit')) {
        this.setBlockStatus(blockId, {state: 'blocked', text: '该 HTML 块未声明 submit 事件（仅本地交互，不会上传）'});
        return true;
      }
    }
    const values = isPlainObject(data) ? data : (data === undefined || data === null ? {} : {value: data});
    const submissionId = createSubmissionId();
    const snapshot = this.snapshotForBlock(blockId);
    void this.submitM2Action({
      blockId,
      surfaceId: '',
      event: 'submit',
      values,
      snapshot,
      submissionId,
      surface: null
    });
    return true;
  }

  private snapshotForBlock(blockId: string): any {
    const entry = this.entries.get(blockId);
    if(entry && entry.kind === 'a2ui') {
      const surface = (entry as A2uiEntry).getSurface();
      if(surface) return cloneJson(surface.dataModel);
      return {};
    }
    for(const candidate of this.entries.values()) {
      if(candidate.kind !== 'a2ui') continue;
      const surface = (candidate as A2uiEntry).getSurface();
      if(surface) return cloneJson(surface.dataModel);
    }
    return {};
  }

  private async submitM2Action(input: {
    blockId: string;
    surfaceId: string;
    event: string;
    values: any;
    snapshot: any;
    submissionId: string;
    surface: A2UISurface | null;
  }): Promise<void> {
    if(this.disposed) return;
    if(!this.envelope.m2) return;
    if(!this.envelope.adapter) {
      this.setBlockStatus(input.blockId, {state: 'error', text: this.envelope.adapterError ? `适配器无效：${this.envelope.adapterError}` : '消息缺少有效 adapter，无法提交'});
      return;
    }
    if(this.connectionState === 'expired') {
      this.setBlockStatus(input.blockId, {state: 'error', text: '界面连接已过期/失效，请重新打开最新消息'});
      return;
    }
    const signature = `${input.blockId}|${input.surfaceId}|${input.event}|${stableStringify(input.values)}`;
    const existing = this.m2Inflight.get(signature);
    if(existing) {
      await existing;
      return;
    }
    const run = this.performM2Post(input, signature);
    this.m2Inflight.set(signature, run);
    try {
      await run;
    } finally {
      if(this.m2Inflight.get(signature) === run) this.m2Inflight.delete(signature);
    }
  }

  private async ensureBotMessageId(): Promise<string | null> {
    if(this.serverBotMessageId) return this.serverBotMessageId;
    try { await this.bootstrapPromise; } catch {}
    if(this.disposed) return null;
    return this.serverBotMessageId;
  }

  private async performM2Post(input: {
    blockId: string;
    surfaceId: string;
    event: string;
    values: any;
    snapshot: any;
    submissionId: string;
    surface: A2UISurface | null;
  }, signature: string, prebuiltBody?: M2ActionBody): Promise<void> {
    if(this.disposed) return;
    const adapter = this.getAdapter();
    if(!adapter) {
      this.setBlockStatus(input.blockId, {state: 'error', text: '消息缺少有效 adapter，无法提交'});
      return;
    }
    if(this.connectionState === 'expired') {
      this.setBlockStatus(input.blockId, {state: 'error', text: '界面连接已过期/失效，请重新打开最新消息'});
      return;
    }
    let body: M2ActionBody;
    if(prebuiltBody) {
      body = prebuiltBody;
    } else {
      const botMessageId = await this.ensureBotMessageId();
      if(this.disposed) return;
      if(!botMessageId) {
        const message = this.bindingError ?? '无法取得服务端消息绑定，请重试/刷新';
        this.setBlockStatus(input.blockId, {state: 'error', text: message, resync: () => void this.retryBindingAndSnapshot()});
        return;
      }
      const identity = deriveLocalIdentity(this.currentContext, this.hooks.getAccountId);
      if(identity.identitySource === 'fallback') {
        this.recordDiagnostic({kind: 'm2-identity', message: 'accountId 无法从 app.account 取得，回退 anon（可能导致 forbidden_identity）'});
      }
      body = buildM2ActionBody({
        identity,
        botMessageId,
        uiId: this.envelope.id,
        blockId: input.blockId,
        surfaceId: input.surfaceId,
        revision: this.documentRevision,
        submissionId: input.submissionId,
        event: input.event,
        values: input.values,
        snapshot: input.snapshot
      });
    }
    this.setBlockStatus(input.blockId, {
      state: 'submitting',
      text: '提交中…',
      attrs: {submissionId: input.submissionId, revision: String(body.revision)}
    });
    const result = await postM2Action(adapter, body, {
      signal: this.lifetimeAbort.signal,
      timeoutMs: this.options.fetchTimeoutMs,
      fetchImpl: this.options.fetchImpl
    });
    if(this.disposed) return;
    if('ack' in result) {
      const ack = result.ack;
      const summary = typeof ack.summary === 'string' && ack.summary ? ack.summary :
        (ack.duplicate ? '已处理（重复提交）' : ack.status === 'done' ? '已完成' : '已收到');
      const state = ack.duplicate ? 'duplicate' : (ack.status || 'accepted');
      this.setBlockStatus(input.blockId, {
        state,
        text: summary,
        attrs: {
          submissionId: String(ack.submissionId ?? input.submissionId),
          revision: ack.revision !== undefined && ack.revision !== null ? String(ack.revision) : '',
          status: String(ack.status ?? ''),
          delivery: String(ack.delivery ?? ''),
          duplicate: ack.duplicate ? 'true' : 'false'
        }
      });
      this.m2RetryByBlock.delete(input.blockId);
      this.m2RetryInflight.delete(input.blockId);
      if(input.surface) {
        try { input.surface.acknowledgeSubmission(input.submissionId, input.snapshot); } catch {}
      }
      return;
    }
    const err = result.error;
    if(err.code === 'unauthorized' || result.status === 401 || err.status === 401) {
      this.handleM2Failure(err, 'action');
      this.setBlockStatus(input.blockId, {state: 'error', text: `界面连接已过期/失效：${err.message}（不会退回聊天发送）`});
      this.m2RetryByBlock.delete(input.blockId);
      this.m2RetryInflight.delete(input.blockId);
      return;
    }
    if(err.code === 'stale_revision') {
      const current = this.documentRevision;
      const serverRev = err.currentRevision !== undefined ? `，服务端 r${err.currentRevision}` : '';
      this.setBlockStatus(input.blockId, {
        state: 'stale',
        text: `${err.message || '界面版本已更新'}（当前显示 r${current}${serverRev}；不会自动重放旧提交）`,
        resync: () => void this.syncSnapshot('manual-stale')
      });
      this.m2RetryByBlock.delete(input.blockId);
      this.m2RetryInflight.delete(input.blockId);
      void this.syncSnapshot('stale-revision');
      return;
    }
    const retryable = err.retryable || ['network_error', 'timeout', 'rate_limited', 'wake_failed', 'upstream_unavailable', 'submission_in_progress'].includes(err.code) ||
      result.status === 429 || (result.status !== undefined && result.status >= 500);
    if(retryable) {
      this.m2RetryByBlock.set(input.blockId, {body, submissionId: input.submissionId, snapshot: input.snapshot, surface: input.surface});
      this.m2RetryInflight.delete(input.blockId);
      this.setBlockStatus(input.blockId, {
        state: 'error',
        text: `${err.message || '提交失败'}（可重试；将复用同一 submissionId 与相同请求体）`,
        retry: () => void this.retryM2Action(input.blockId)
      });
      return;
    }
    this.m2RetryByBlock.delete(input.blockId);
    this.m2RetryInflight.delete(input.blockId);
    let text = `${err.message || '提交失败'}（${err.code}）`;
    if(err.code === 'local_only_event') text = `本地动作应在客户端完成，不应上传（${err.message}）`;
    else if(err.code === 'idempotency_conflict') text = `同一 submissionId 对应不同请求内容，已拒绝；请重新点击提交生成新的 submissionId（${err.message}）`;
    this.setBlockStatus(input.blockId, {state: 'error', text});
  }

  private async retryM2Action(blockId: string): Promise<void> {
    if(this.disposed) return;
    const retry = this.m2RetryByBlock.get(blockId);
    if(!retry) return;
    if(this.m2RetryInflight.has(blockId)) return;
    this.m2RetryInflight.add(blockId);
    try {
      await this.performM2Post({
        blockId,
        surfaceId: retry.body.surfaceId,
        event: retry.body.event,
        values: retry.body.values,
        snapshot: retry.snapshot,
        submissionId: retry.submissionId,
        surface: retry.surface
      }, `retry:${blockId}`, retry.body);
    } finally {
      this.m2RetryInflight.delete(blockId);
    }
  }

  setBlockStatus(blockId: string, opts: {state: string; text: string; retry?: () => void; resync?: () => void; attrs?: Record<string, string>}): void {
    if(this.disposed) return;
    const entry = this.entries.get(blockId);
    if(!entry) return;
    let el = entry.wrapper.querySelector(':scope > [data-role="m2-action-status"]') as HTMLElement | null;
    if(!el) {
      el = createEl('div', 'iui-m2-status');
      el.dataset.role = 'm2-action-status';
      el.setAttribute('aria-live', 'polite');
      entry.wrapper.appendChild(el);
    }
    el.dataset.state = opts.state;
    el.replaceChildren();
    const textEl = createEl('div', 'iui-m2-status__text');
    textEl.textContent = opts.text;
    el.appendChild(textEl);
    if(opts.attrs) {
      for(const [key, value] of Object.entries(opts.attrs)) el.dataset[key] = value;
    }
    if(opts.retry) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'a2ui-btn a2ui-btn--tonal iui-m2-status__btn';
      button.dataset.role = 'm2-retry';
      button.textContent = '重试';
      button.addEventListener('click', () => opts.retry?.());
      el.appendChild(button);
    }
    if(opts.resync) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'a2ui-btn a2ui-btn--tonal iui-m2-status__btn';
      button.dataset.role = 'm2-resync';
      button.textContent = '刷新';
      button.addEventListener('click', () => opts.resync?.());
      el.appendChild(button);
    }
  }

  /* ----------------------------- banner ----------------------------- */

  private setConnectionBanner(state: string, text: string, opts: {includeFallback?: boolean; retry?: () => void} = {}): void {
    if(this.disposed) return;
    if(!this.bannerEl) {
      this.bannerEl = createEl('div', 'iui-m2-banner');
      this.bannerEl.dataset.role = 'm2-connection-status';
      const body = createEl('div', 'iui-m2-banner__text');
      body.dataset.role = 'm2-connection-text';
      this.bannerEl.appendChild(body);
      this.node.appendChild(this.bannerEl);
    }
    this.bannerEl.dataset.state = state;
    this.bannerEl.replaceChildren();
    const textEl = createEl('div', 'iui-m2-banner__text');
    textEl.dataset.role = 'm2-connection-text';
    textEl.textContent = `⚠ ${text}`;
    this.bannerEl.appendChild(textEl);
    if(opts.includeFallback) {
      const fallback = this.envelope.fallback || this.envelope.blocks.map((block) => (block as any).fallback || '').filter(Boolean).join(' ');
      if(fallback) {
        const fb = createEl('div', 'iui-m2-banner__fallback');
        fb.dataset.role = 'm2-fallback';
        fb.textContent = fallback;
        this.bannerEl.appendChild(fb);
      }
    }
    if(opts.retry) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'a2ui-btn a2ui-btn--tonal iui-m2-banner__btn';
      button.dataset.role = 'm2-banner-retry';
      button.textContent = '重试/刷新';
      button.addEventListener('click', () => opts.retry?.());
      this.bannerEl.appendChild(button);
    }
  }

  private clearBannerIf(states: string[]): void {
    if(!this.bannerEl) return;
    if(states.includes(this.bannerEl.dataset.state ?? '')) {
      this.bannerEl.remove();
      this.bannerEl = null;
    }
  }

  /* ----------------------------- lifecycle ----------------------------- */

  dispose(): void {
    if(this.disposed) return;
    this.disposed = true;
    this.stopSse();
    try { this.lifetimeAbort.abort(); } catch {}
    this.m2RetryByBlock.clear();
    this.m2Inflight.clear();
    this.m2RetryInflight.clear();
    for(const entry of this.entries.values()) this.disposeEntry(entry);
    this.entries.clear();
    this.node.replaceChildren();
  }
}

type EntryContext = EnvelopeController;

interface BlockEntry {
  kind: EnvelopeBlock['kind'];
  wrapper: HTMLElement;
  update: (block: EnvelopeBlock, renderContext: MessageRenderContext, envelope: IntelligentEnvelope) => void;
  dispose: () => void;
}

class MarkdownEntry implements BlockEntry {
  readonly kind = 'markdown' as const;
  readonly wrapper: HTMLElement;
  private controller: EntryContext;
  private body: HTMLElement;
  private lastText: string | null = null;
  private lastError: string | undefined;

  constructor(wrapper: HTMLElement, controller: EntryContext, block: EnvelopeMarkdownBlock) {
    this.wrapper = wrapper;
    this.controller = controller;
    this.body = createEl('div', 'iui-block__markdown tweb-md-body');
    wrapper.appendChild(this.body);
    this.update(block);
  }

  update(block: EnvelopeBlock, _ctx?: MessageRenderContext, _envelope?: IntelligentEnvelope): void {
    if(block.kind !== 'markdown') return;
    const markdown = block as EnvelopeMarkdownBlock;
    if(markdown.text === this.lastText && markdown.error === this.lastError) return;
    this.lastText = markdown.text;
    this.lastError = markdown.error;
    this.body.replaceChildren();
    if(markdown.error) {
      this.body.appendChild(errorCard(markdown.error));
      if(!markdown.text) return;
    }
    try {
      const fragment = renderMarkdownToFragment(markdown.text, {breaks: true});
      this.body.appendChild(fragment);
    } catch (error: any) {
      this.body.appendChild(errorCard(`Markdown 渲染失败：${String(error?.message ?? error)}`));
      if(markdown.text) {
        const fallback = createEl('pre', 'iui-block__fallback');
        fallback.textContent = markdown.text;
        this.body.appendChild(fallback);
      }
    }
  }

  dispose(): void {
    this.body.replaceChildren();
  }
}

class UnknownEntry implements BlockEntry {
  readonly kind = 'unknown' as const;
  readonly wrapper: HTMLElement;
  private lastKey = '';

  constructor(wrapper: HTMLElement, block: EnvelopeUnknownBlock) {
    this.wrapper = wrapper;
    this.update(block);
  }

  update(block: EnvelopeBlock): void {
    if(block.kind !== 'unknown') return;
    const unknown = block as EnvelopeUnknownBlock;
    const key = `${unknown.error}|${unknown.title ?? ''}|${unknown.fallback}|${unknown.text ?? ''}|${unknown.originalKind}`;
    if(key === this.lastKey) return;
    this.lastKey = key;
    this.wrapper.replaceChildren();
    if(unknown.title) {
      const title = createEl('div', 'iui-block__title');
      title.dataset.role = 'block-title';
      title.textContent = unknown.title;
      this.wrapper.appendChild(title);
    }
    this.wrapper.appendChild(errorCard(unknown.error));
    const fallbackText = unknown.fallback || unknown.text || '';
    if(fallbackText) {
      const fallback = createEl('div', 'iui-block__fallback');
      fallback.dataset.role = 'block-fallback';
      fallback.textContent = fallbackText;
      this.wrapper.appendChild(fallback);
    }
  }

  dispose(): void {
    this.wrapper.replaceChildren();
  }
}

class HtmlEntry implements BlockEntry {
  readonly kind = 'html' as const;
  readonly wrapper: HTMLElement;
  private controller: EntryContext;
  private view: HtmlBlockView | null = null;
  private placeholder: HTMLElement | null = null;
  private noticeEl: HTMLElement | null = null;
  private resolvedHtml: string | null = null;
  private resolvedSha: string | null = null;
  private pendingSha: string | null = null;
  private sourceAbort: AbortController | null = null;
  private generation = 0;
  private lastTrust: EnvelopeTrust | null = null;
  private currentBlock: EnvelopeHtmlBlock;
  private disposed = false;

  constructor(wrapper: HTMLElement, controller: EntryContext, block: EnvelopeHtmlBlock, renderContext: MessageRenderContext) {
    this.wrapper = wrapper;
    this.controller = controller;
    this.currentBlock = block;
    this.applyBlock(block, renderContext, controller.getCurrentEnvelope());
  }

  private callbacks() {
    const controller = this.controller;
    return {
      getRenderContext: () => controller.getContext(),
      getMessageId: () => baseMessageIdOf(controller.getContext()),
      emitAction: (payload: Record<string, any>, ctx: any) => controller.emitIntelligentAction(payload, ctx),
      onDiagnostic: (diagnostic: HtmlBlockDiagnostic) => {
        controller.recordDiagnostic({
          kind: diagnostic.kind,
          message: diagnostic.message,
          blockId: diagnostic.blockId,
          detail: diagnostic.detail
        });
      },
      adapterSubmit: (input: {blockId: string; data: any; json: string}) => {
        if(!controller.isM2()) return false;
        controller.handleHtmlAdapterSubmit(input.blockId, input.data);
        return true;
      },
      getSubmitBlockedReason: () => {
        if(!controller.isM2()) return null;
        const events = this.currentBlock.bridge?.events;
        if(!Array.isArray(events) || !events.includes('submit')) {
          return '该 HTML 块未声明 submit 事件（仅本地交互，不会上传）';
        }
        return null;
      },
      onSubmitBlocked: (reason: string) => {
        controller.setBlockStatus(this.currentBlock.id, {state: 'blocked', text: reason});
      }
    };
  }

  private abortSource(): void {
    this.generation += 1;
    if(this.sourceAbort) {
      try { this.sourceAbort.abort(); } catch {}
      this.sourceAbort = null;
    }
    this.pendingSha = null;
  }

  private clearPlaceholder(): void {
    if(this.placeholder) {
      this.placeholder.remove();
      this.placeholder = null;
    }
  }

  private updateNotice(text: string | null, state = 'loading'): void {
    if(!text) {
      if(this.noticeEl) {
        this.noticeEl.remove();
        this.noticeEl = null;
      }
      return;
    }
    if(!this.noticeEl) {
      this.noticeEl = createEl('div', 'iui-html-source-note');
      this.noticeEl.dataset.role = 'html-source-note';
      this.wrapper.appendChild(this.noticeEl);
    }
    this.noticeEl.dataset.state = state;
    this.noticeEl.textContent = `⚠ ${text}`;
  }

  private renderPlaceholder(block: EnvelopeHtmlBlock, trust: EnvelopeTrust, state: 'loading' | 'error', message?: string): void {
    this.clearPlaceholder();
    const box = createEl('div', 'iui-html-block');
    box.dataset.htmlTrust = trust.reason;
    box.dataset.htmlSourceState = state;
    if(block.title) {
      const title = createEl('div', 'iui-html-block__title');
      title.dataset.role = 'html-title';
      title.textContent = block.title;
      box.appendChild(title);
    }
    if(state === 'error' && message) {
      const errorEl = createEl('div', 'a2ui-error iui-html-block__error');
      errorEl.setAttribute('role', 'alert');
      errorEl.dataset.role = 'html-error';
      errorEl.textContent = `⚠ ${message}`;
      box.appendChild(errorEl);
    } else if(state === 'loading') {
      const loading = createEl('div', 'iui-html-loading');
      loading.dataset.role = 'html-loading';
      loading.textContent = '正在加载 HTML 源…';
      box.appendChild(loading);
    }
    if(block.fallback) {
      const fallback = createEl('div', 'iui-html-block__fallback');
      fallback.dataset.role = 'html-fallback';
      fallback.textContent = block.fallback;
      box.appendChild(fallback);
    }
    this.placeholder = box;
    this.wrapper.appendChild(box);
  }

  private ensureView(block: EnvelopeHtmlBlock, trust: EnvelopeTrust, html: string): void {
    this.clearPlaceholder();
    const resolvedBlock: EnvelopeHtmlBlock = {...block, html, error: undefined};
    if(!this.view) {
      this.view = new HtmlBlockView(resolvedBlock, trust, this.callbacks());
      this.wrapper.appendChild(this.view.node);
    } else {
      if(!this.view.node.parentNode) this.wrapper.appendChild(this.view.node);
      this.view.update(resolvedBlock, trust);
    }
  }

  private degradeFormat(block: EnvelopeHtmlBlock, trust: EnvelopeTrust, message: string): void {
    this.abortSource();
    this.updateNotice(null);
    if(this.view) {
      try { this.view.dispose(); } catch {}
      this.view = null;
    }
    this.resolvedHtml = null;
    this.resolvedSha = null;
    this.wrapper.dataset.htmlTrust = trust.reason;
    this.renderPlaceholder(block, trust, 'error', message);
  }

  private async loadSource(block: EnvelopeHtmlBlock, trust: EnvelopeTrust, sourceSha: string, abort: AbortController, generation: number): Promise<void> {
    await this.controller.waitForBootstrap();
    if(this.disposed || generation !== this.generation) return;
    if(!this.controller.hasUsableAdapter()) {
      this.pendingSha = null;
      const message = this.controller.getConnectionState() === 'expired' ?
        '界面连接已过期/失效，无法加载 HTML 源' :
        'HTML source 块需要有效的 envelope.adapter（M2）';
      if(this.view) {
        this.updateNotice(message, 'error');
      } else {
        this.renderPlaceholder(block, trust, 'error', message);
      }
      return;
    }
    const adapter = this.controller.getAdapter();
    if(!adapter) {
      this.pendingSha = null;
      this.renderPlaceholder(block, trust, 'error', 'HTML source 块需要有效的 envelope.adapter（M2）');
      return;
    }
    const result = await fetchVerifiedSource(adapter, block.source!, 'html', {
      cache: this.controller.getSourceCache(),
      signal: abort.signal,
      fetchImpl: this.controller.getFetchImpl(),
      timeoutMs: this.controller.getFetchTimeoutMs()
    });
    if(this.disposed || generation !== this.generation) return;
    this.pendingSha = null;
    if('code' in result) {
      if(result.code === 'aborted') return;
      this.controller.recordDiagnostic({kind: 'm2-source', blockId: block.id, message: `HTML 源加载失败：${result.code} ${result.message}`});
      if(this.view && this.resolvedHtml !== null) {
        try { this.view.update({...block, html: this.resolvedHtml, error: undefined}, trust); } catch {}
        this.updateNotice(`HTML 源加载失败：${result.message}（保留上一版）`, 'error');
      } else {
        this.renderPlaceholder(block, trust, 'error', `HTML 源加载失败：${result.message}`);
      }
      return;
    }
    this.resolvedHtml = result.text;
    this.resolvedSha = sourceSha;
    this.updateNotice(null);
    this.ensureView(block, trust, result.text);
  }

  private applyBlock(block: EnvelopeHtmlBlock, renderContext: MessageRenderContext, envelope: IntelligentEnvelope): void {
    if(this.disposed) return;
    this.currentBlock = block;
    const trust = classifyHtmlTrust(renderContext, envelope, block, this.controller.getTrustedHtmlBotIds());
    this.lastTrust = trust;
    this.wrapper.dataset.htmlTrust = trust.reason;
    if(block.error) {
      this.degradeFormat(block, trust, block.error);
      return;
    }
    if(block.source) {
      const sha = block.source.sha256;
      if(this.resolvedSha === sha && this.resolvedHtml !== null) {
        this.abortSource();
        this.updateNotice(null);
        this.ensureView(block, trust, this.resolvedHtml);
        return;
      }
      if(this.pendingSha === sha) {
        // Already fetching this source; update meta/trust on old view if any.
        if(this.view && this.resolvedHtml !== null) {
          try { this.view.update({...block, html: this.resolvedHtml, error: undefined}, trust); } catch {}
        }
        return;
      }
      this.abortSource();
      const abort = new AbortController();
      this.sourceAbort = abort;
      const generation = this.generation;
      this.pendingSha = sha;
      if(this.view && this.resolvedHtml !== null) {
        try { this.view.update({...block, html: this.resolvedHtml, error: undefined}, trust); } catch {}
        this.updateNotice('正在加载 HTML 源…', 'loading');
      } else {
        this.renderPlaceholder(block, trust, 'loading');
      }
      void this.loadSource(block, trust, sha, abort, generation);
      return;
    }
    if(block.html && block.html.trim()) {
      this.abortSource();
      this.updateNotice(null);
      this.resolvedHtml = block.html;
      this.resolvedSha = null;
      this.ensureView(block, trust, block.html);
      return;
    }
    this.degradeFormat(block, trust, block.error ?? (this.controller.isM2() ? 'M2 HTML 块缺少 source' : 'HTML 块缺少 html 字符串'));
  }

  update(block: EnvelopeBlock, renderContext: MessageRenderContext, envelope: IntelligentEnvelope): void {
    if(block.kind !== 'html') return;
    this.applyBlock(block as EnvelopeHtmlBlock, renderContext, envelope);
  }

  dispose(): void {
    this.disposed = true;
    this.abortSource();
    if(this.view) {
      try { this.view.dispose(); } catch {}
      this.view = null;
    }
    this.clearPlaceholder();
    this.updateNotice(null);
    this.wrapper.replaceChildren();
  }
}

class A2uiEntry implements BlockEntry {
  readonly kind = 'a2ui' as const;
  readonly wrapper: HTMLElement;
  private controller: EntryContext;
  private body: HTMLElement;
  private header: HTMLElement | null = null;
  private errorEl: HTMLElement | null = null;
  private noticeEl: HTMLElement | null = null;
  private fallbackEl: HTMLElement | null = null;
  private surface: A2UISurface | null = null;
  private surfaceId: string | null = null;
  private declaredSurfaceId: string | null = null;
  private lastPayloadKey = '';
  private lastOverlayKey = '';
  private lastBlock: EnvelopeA2uiBlock | null = null;
  private resolvedSourceSha: string | null = null;
  private pendingSourceSha: string | null = null;
  private sourceAbort: AbortController | null = null;
  private generation = 0;
  private disposed = false;

  constructor(wrapper: HTMLElement, controller: EntryContext, block: EnvelopeA2uiBlock, renderContext: MessageRenderContext) {
    this.wrapper = wrapper;
    this.controller = controller;
    this.body = createEl('div', 'iui-block__a2ui');
    wrapper.appendChild(this.body);
    this.declaredSurfaceId = block.surfaceId ?? null;
    this.applyBlock(block, renderContext, controller.getCurrentEnvelope());
  }

  get blockId(): string {
    return this.wrapper.dataset.blockId ?? '';
  }

  getSurface(): A2UISurface | null {
    return this.surface;
  }

  getDeclaredSurfaceId(): string | null {
    return this.declaredSurfaceId;
  }

  private abortSource(): void {
    this.generation += 1;
    if(this.sourceAbort) {
      try { this.sourceAbort.abort(); } catch {}
      this.sourceAbort = null;
    }
    this.pendingSourceSha = null;
  }

  private clearSurface(): void {
    if(!this.surface) return;
    const surface = this.surface;
    this.surface = null;
    this.surfaceId = null;
    this.lastPayloadKey = '';
    this.lastOverlayKey = '';
    try {
      this.controller.getHooks().onSurfaceDisposed?.(surface);
    } catch {}
    try {
      surface.dispose();
    } catch {}
  }

  private clearNotice(): void {
    if(this.noticeEl) {
      this.noticeEl.remove();
      this.noticeEl = null;
    }
  }

  private clearFallback(): void {
    if(this.fallbackEl) {
      this.fallbackEl.remove();
      this.fallbackEl = null;
    }
  }

  private showFallback(block: EnvelopeA2uiBlock): void {
    if(!block.fallback) {
      this.clearFallback();
      return;
    }
    if(!this.fallbackEl) {
      this.fallbackEl = createEl('div', 'iui-block__fallback');
      this.fallbackEl.dataset.role = 'a2ui-fallback';
      this.wrapper.appendChild(this.fallbackEl);
    }
    this.fallbackEl.textContent = block.fallback;
  }

  private showNotice(text: string, state: string): void {
    if(!this.noticeEl) {
      this.noticeEl = createEl('div', 'iui-a2ui-source-note');
      this.noticeEl.dataset.role = 'a2ui-source-note';
      this.wrapper.appendChild(this.noticeEl);
    }
    this.noticeEl.dataset.state = state;
    this.noticeEl.textContent = `⚠ ${text}`;
  }

  private renderStatus(block: EnvelopeA2uiBlock, message: string | null): void {
    if(this.errorEl) {
      this.errorEl.remove();
      this.errorEl = null;
    }
    if(message) {
      const node = errorCard(message);
      this.errorEl = node;
      this.wrapper.insertBefore(node, this.body);
    }
    if(block.title) {
      if(!this.header) {
        this.header = createEl('div', 'iui-block__title');
        this.header.dataset.role = 'block-title';
        this.wrapper.insertBefore(this.header, this.wrapper.firstChild);
      }
      this.header.textContent = block.title;
      this.header.style.display = '';
    } else if(this.header) {
      this.header.style.display = 'none';
    }
  }

  private renderBodyPlaceholder(block: EnvelopeA2uiBlock, state: 'loading' | 'error', message?: string): void {
    this.clearSurface();
    this.body.replaceChildren();
    if(state === 'loading') {
      const loading = createEl('div', 'iui-a2ui-loading');
      loading.dataset.role = 'a2ui-loading';
      loading.textContent = '正在加载 A2UI 源…';
      this.body.appendChild(loading);
    } else if(message) {
      this.body.appendChild(errorCard(message));
    }
    if(block.fallback) {
      const fallback = createEl('div', 'iui-block__fallback');
      fallback.dataset.role = 'a2ui-fallback';
      fallback.textContent = block.fallback;
      this.body.appendChild(fallback);
    }
  }

  private validateParsed(block: EnvelopeA2uiBlock, parsed: any, rawPayload?: any): string | null {
    if(this.controller.isM2() && rawPayload !== undefined) {
      const shapeError = validateM2A2uiPayload(rawPayload, block.surfaceId, block.catalogId);
      if(shapeError) return shapeError;
    }
    if(block.surfaceId && parsed.surfaceId !== block.surfaceId) {
      return `A2UI payload surfaceId(${parsed.surfaceId}) 与 block.surfaceId(${block.surfaceId}) 不一致`;
    }
    if(block.catalogId && parsed.catalogId && parsed.catalogId !== block.catalogId) {
      return `A2UI payload catalogId(${parsed.catalogId}) 与 block.catalogId(${block.catalogId}) 不一致`;
    }
    if(block.catalogId && !parsed.catalogId) parsed.catalogId = block.catalogId;
    return null;
  }

  private ensureSurface(block: EnvelopeA2uiBlock, parsed: any, wrapped: any, renderContext: MessageRenderContext): void {
    const validationError = this.validateParsed(block, parsed, wrapped);
    if(validationError) {
      this.formatDegrade(block, validationError);
      return;
    }
    const overlay = this.controller.getServerDataModel(block.id);
    const overlayKey = overlay !== undefined ? stableStringify(overlay) : '';
    const payloadKey = `${block.id}|${parsed.surfaceId}|${stableStringify(wrapped)}|${block.surfaceId ?? ''}|${block.catalogId ?? ''}`;
    this.declaredSurfaceId = parsed.surfaceId;
    this.renderStatus(block, null);
    this.clearNotice();
    this.clearFallback();
    if(this.surface && this.surfaceId === parsed.surfaceId) {
      if(this.lastPayloadKey !== payloadKey) {
        this.lastPayloadKey = payloadKey;
        this.lastOverlayKey = overlayKey;
        this.surface.applyParsed(parsed, {baseDataModel: overlay !== undefined ? cloneJson(overlay) : undefined});
      } else if(overlay !== undefined && overlayKey !== this.lastOverlayKey) {
        this.lastOverlayKey = overlayKey;
        this.surface.applyServerDataModel(cloneJson(overlay));
      }
      this.lastBlock = block;
      return;
    }
    this.clearSurface();
    this.body.replaceChildren();
    this.lastBlock = block;
    this.lastPayloadKey = payloadKey;
    this.lastOverlayKey = overlayKey;
    this.surfaceId = parsed.surfaceId;
    const baseId = baseMessageIdOf(renderContext);
    const blockMessageId = `${baseId}#${block.id}`;
    const hooks = this.controller.getHooks();
    const contextRef = () => this.controller.getContext();
    const controller = this.controller;
    let surface: A2UISurface;
    surface = new A2UISurface({
      parsed,
      baseDataModel: overlay !== undefined ? cloneJson(overlay) : undefined,
      messageId: blockMessageId,
      peerId: renderContext.peerId ?? renderContext.message?.peerId,
      mid: renderContext.mid ?? renderContext.message?.mid,
      scope: controller.getSurfaceScope(renderContext),
      container: this.body,
      catalog: getCatalogDefinition(parsed.catalogId ?? block.catalogId ?? undefined) ?? undefined,
      onAction: (currentSurface, name, context, meta) => {
        const capture: StructuredSubmission | undefined = meta?.submission;
        const payload: A2UIActionPayload = {
          surfaceId: currentSurface.surfaceId,
          catalogId: currentSurface.catalogId,
          name,
          context,
          origin: String(meta?.origin ?? 'user'),
          messageId: blockMessageId,
          submissionId: capture?.submissionId,
          submittedAt: capture?.at,
          version: capture?.version,
          snapshot: capture?.snapshot,
          submission: capture
        };
        const ctxNow = contextRef();
        hooks.onAction?.(payload, ctxNow);
        if(controller.isM2()) {
          controller.handleSurfaceAction(block.id, currentSurface, name, context, meta ?? {});
        } else if(controller.getSendActionAsMessage() && ctxNow?.actions?.sendText) {
          void Promise.resolve(ctxNow.actions.sendText(
            formatA2UIActionText(payload),
            {source: 'a2ui', surfaceId: payload.surfaceId, action: name, context, blockId: block.id}
          )).catch(() => false);
        }
        return {ok: true, emit: true, name, context, submissionId: payload.submissionId};
      },
      onSubmission: (submission) => {
        hooks.onSubmission?.(submission, contextRef());
      },
      onHostAction: (payload) => {
        hooks.onHostAction?.(payload, contextRef());
      }
    });
    this.surface = surface;
    hooks.onSurfaceCreated?.(surface, contextRef());
  }

  private formatDegrade(block: EnvelopeA2uiBlock, message: string): void {
    this.abortSource();
    this.clearSurface();
    this.clearNotice();
    this.clearFallback();
    this.renderStatus(block, message);
    this.showFallback(block);
    this.body.replaceChildren();
  }

  private async loadSource(block: EnvelopeA2uiBlock, wrapped: any, renderContext: MessageRenderContext, sha: string, abort: AbortController, generation: number): Promise<string | null> {
    await this.controller.waitForBootstrap();
    if(this.disposed || generation !== this.generation) return null;
    const fail = (message: string, code = 'm2-source'): null => {
      this.pendingSourceSha = null;
      this.controller.recordDiagnostic({kind: code, blockId: block.id, message});
      if(this.surface) {
        this.showFallback(block);
        this.showNotice(`A2UI 源加载失败：${message}（保留上一版）`, 'error');
      } else {
        this.renderStatus(block, null);
        this.renderBodyPlaceholder(block, 'error', `A2UI 源加载失败：${message}`);
      }
      return null;
    };
    if(!this.controller.hasUsableAdapter()) {
      return fail(this.controller.getConnectionState() === 'expired' ? '界面连接已过期/失效' : 'A2UI source 块需要有效的 envelope.adapter（M2）');
    }
    const adapter = this.controller.getAdapter();
    if(!adapter) return fail('A2UI source 块需要有效的 envelope.adapter（M2）');
    const result = await fetchVerifiedSource(adapter, block.source!, 'a2ui', {
      cache: this.controller.getSourceCache(),
      signal: abort.signal,
      fetchImpl: this.controller.getFetchImpl(),
      timeoutMs: this.controller.getFetchTimeoutMs()
    });
    if(this.disposed || generation !== this.generation) return null;
    if('code' in result) {
      if(result.code === 'aborted') return null;
      return fail(`${result.code} ${result.message}`);
    }
    let rawPayload: any;
    try {
      rawPayload = JSON.parse(result.text);
    } catch (error: any) {
      return fail(`A2UI 源不是合法 JSON：${String(error?.message ?? error)}`);
    }
    const parsed = parseA2UIObject(rawPayload);
    if(!parsed) return fail('A2UI 源无有效消息（需要 surfaceId + messages/createSurface）');
    const validationError = this.validateParsed(block, parsed, rawPayload);
    if(validationError) return fail(validationError);
    this.pendingSourceSha = null;
    this.resolvedSourceSha = sha;
    this.lastBlock = block;
    this.ensureSurface(block, parsed, rawPayload, renderContext);
    return null;
  }

  private applyBlock(block: EnvelopeA2uiBlock, renderContext: MessageRenderContext, envelope: IntelligentEnvelope): void {
    if(this.disposed) return;
    this.lastBlock = block;
    if(block.surfaceId) this.declaredSurfaceId = block.surfaceId;
    if(block.error) {
      this.formatDegrade(block, block.error);
      return;
    }
    if(block.source) {
      const sha = block.source.sha256;
      if(this.resolvedSourceSha === sha && this.surface) {
        if(block.surfaceId && this.surfaceId && block.surfaceId !== this.surfaceId) {
          this.formatDegrade(block, `A2UI block.surfaceId(${block.surfaceId}) 与当前 surface(${this.surfaceId}) 不一致`);
          return;
        }
        this.abortSource();
        this.clearNotice();
        this.clearFallback();
        // Re-validate/apply payload if overlay or metadata changed; payload itself immutable.
        if(this.lastBlock && block.surfaceId) this.declaredSurfaceId = block.surfaceId;
        const overlay = this.controller.getServerDataModel(block.id);
        if(overlay !== undefined) {
          const overlayKey = stableStringify(overlay);
          if(overlayKey !== this.lastOverlayKey && this.surface) {
            this.lastOverlayKey = overlayKey;
            this.surface.applyServerDataModel(cloneJson(overlay));
          }
        }
        this.renderStatus(block, null);
        return;
      }
      if(this.pendingSourceSha === sha) return;
      this.abortSource();
      const abort = new AbortController();
      this.sourceAbort = abort;
      const generation = this.generation;
      this.pendingSourceSha = sha;
      if(this.surface) {
        this.showNotice('正在加载 A2UI 源…', 'loading');
      } else {
        this.renderStatus(block, null);
        this.renderBodyPlaceholder(block, 'loading');
      }
      void this.loadSource(block, null, renderContext, sha, abort, generation);
      return;
    }
    const wrapped = isPlainObject(block.a2ui) ? block.a2ui : null;
    if(!wrapped) {
      this.formatDegrade(block, this.controller.isM2() ? 'A2UI 块缺少 payload 或 source' : 'A2UI 块缺少 a2ui 对象');
      return;
    }
    const parsed = parseA2UIObject(wrapped);
    if(!parsed) {
      this.formatDegrade(block, 'A2UI 块无有效消息（需要 surfaceId + messages/createSurface）');
      return;
    }
    this.abortSource();
    this.resolvedSourceSha = null;
    this.ensureSurface(block, parsed, wrapped, renderContext);
  }

  applyServerDataModel(dataModel: any): void {
    if(this.disposed) return;
    if(this.surface) {
      this.lastOverlayKey = stableStringify(dataModel);
      this.surface.applyServerDataModel(cloneJson(dataModel));
    }
  }

  update(block: EnvelopeBlock, renderContext: MessageRenderContext, envelope: IntelligentEnvelope): void {
    if(block.kind !== 'a2ui') return;
    this.applyBlock(block as EnvelopeA2uiBlock, renderContext, envelope);
  }

  dispose(): void {
    this.disposed = true;
    this.abortSource();
    this.clearSurface();
    this.clearNotice();
    this.clearFallback();
    this.body.replaceChildren();
    this.wrapper.replaceChildren();
  }
}

const controllerByEnvelopeNode = new WeakMap<Node, EnvelopeControllerHandle>();

export function createEnvelopeController(
  renderContext: MessageRenderContext,
  envelope: IntelligentEnvelope,
  hooks: EnvelopeHooks,
  options: EnvelopeControllerOptions = {}
): EnvelopeControllerHandle {
  const controller = new EnvelopeController(renderContext, envelope, hooks, options);
  const handle: EnvelopeControllerHandle = {
    node: controller.node,
    update: (nextContext, nextEnvelope) => controller.update(nextContext, nextEnvelope),
    dispose: () => controller.dispose(),
    getDiagnostics: () => controller.getDiagnostics(),
    getCurrentEnvelope: () => controller.getCurrentEnvelope(),
    getDocumentRevision: () => controller.getDocumentRevision(),
    getServerBotMessageId: () => controller.getServerBotMessageId(),
    getConnectionState: () => controller.getConnectionState(),
    getDataModels: () => controller.getDataModels(),
    syncSnapshot: (reason?: string) => controller.syncSnapshot(reason)
  };
  controllerByEnvelopeNode.set(controller.node, handle);
  return handle;
}

/** Test/debug helper: diagnostics recorded by envelope/HTML blocks under a node. */
export function getEnvelopeDiagnostics(root: any): EnvelopeDiagnostic[] {
  if(!root) return [];
  const direct = controllerByEnvelopeNode.get(root);
  if(direct) return direct.getDiagnostics();
  if(typeof root.querySelectorAll === 'function') {
    const nodes = [...root.querySelectorAll('.intelligent-ui-envelope')];
    if(root.classList?.contains('intelligent-ui-envelope')) nodes.unshift(root);
    return nodes.flatMap((node) => controllerByEnvelopeNode.get(node)?.getDiagnostics() ?? []);
  }
  return [];
}

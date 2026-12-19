/*
 * DOM renderer for the Intelligent UI mixed-block message envelope.
 *
 * Renders markdown / free-form HTML sandbox / A2UI blocks in order with
 * stable per-block ids. On message updates (revision merge) the same block
 * node is reused; identical HTML blocks keep their iframe untouched so local
 * drag/Canvas/animation state survives. A2UI blocks get their own messageId
 * suffix (`<messageId>#<blockId>`) so two blocks (or old messages) never
 * share surface state.
 */

import type {A2UIActionPayload, A2UIHostActionPayload} from '../../events';
import type {MessageRenderContext} from '../../types';
import type {StructuredSubmission} from './stateStore';
import {A2UISurface} from './surface';
import {getCatalogDefinition} from './catalog';
import {parseA2UIObject, isPlainObject} from './protocol';
import {
  classifyHtmlTrust,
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

export type EnvelopeHooks = {
  onSurfaceCreated?: (surface: A2UISurface, renderContext: MessageRenderContext) => void;
  onSurfaceDisposed?: (surface: A2UISurface) => void;
  onAction?: (payload: A2UIActionPayload, renderContext: MessageRenderContext) => void;
  onSubmission?: (submission: StructuredSubmission, renderContext: MessageRenderContext) => void;
  onHostAction?: (payload: A2UIHostActionPayload, renderContext: MessageRenderContext) => void;
  onIntelligentAction?: (payload: Record<string, any>, renderContext: MessageRenderContext) => void;
};

export type EnvelopeDiagnostic = {
  kind: string;
  message: string;
  blockId?: string;
  expr?: string;
  detail?: any;
  at: number;
};

export type EnvelopeControllerHandle = {
  node: HTMLElement;
  update: (renderContext: MessageRenderContext, next: IntelligentEnvelope) => boolean;
  dispose: () => void;
  getDiagnostics: () => EnvelopeDiagnostic[];
  getCurrentEnvelope: () => IntelligentEnvelope;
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

class EnvelopeController implements EnvelopeControllerHandle {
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

  constructor(renderContext: MessageRenderContext, envelope: IntelligentEnvelope, hooks: EnvelopeHooks, options: {sendActionAsMessage?: boolean; trustedHtmlBotIds?: readonly (string | number)[]} = {}) {
    this.currentContext = renderContext;
    this.envelope = envelope;
    this.hooks = hooks;
    this.sendActionAsMessage = options.sendActionAsMessage !== false;
    this.trustedHtmlBotIds = options.trustedHtmlBotIds;
    this.node = createEl('div', 'intelligent-ui-envelope');
    this.node.dataset.envelopeId = envelope.id;
    this.node.dataset.envelopeRevision = String(envelope.revision);
    this.node.dataset.envelopeVersion = envelope.version;
    this.reconcile(envelope, renderContext, true);
  }

  getDiagnostics(): EnvelopeDiagnostic[] {
    return this.diagnostics.map((entry) => ({...entry}));
  }

  getCurrentEnvelope(): IntelligentEnvelope {
    return this.envelope;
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
  }

  update(renderContext: MessageRenderContext, next: IntelligentEnvelope): boolean {
    if(this.disposed) return false;
    if(next.id !== this.envelope.id) return false;
    if(Number.isFinite(next.revision) && Number.isFinite(this.envelope.revision) && next.revision < this.envelope.revision) {
      // Older revision arriving late: keep the newer merged UI.
      return true;
    }
    this.currentContext = renderContext;
    this.reconcile(next, renderContext, false);
    return true;
  }

  private reconcile(envelope: IntelligentEnvelope, renderContext: MessageRenderContext, initial: boolean): void {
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
      }
    }
    desiredNodes.forEach((wrapper, index) => {
      const current = this.node.childNodes[index] ?? null;
      if(current !== wrapper) this.node.insertBefore(wrapper, current);
    });
    while(this.node.childNodes.length > desiredNodes.length) {
      this.node.removeChild(this.node.lastChild!);
    }
    this.envelope = envelope;
    this.node.dataset.envelopeId = envelope.id;
    this.node.dataset.envelopeRevision = String(envelope.revision);
    this.node.dataset.envelopeVersion = envelope.version;
    this.node.dataset.diagnosticCount = String(this.diagnostics.length);
    if(initial) this.node.dataset.blockCount = String(envelope.blocks.length);
    else this.node.dataset.blockCount = String(envelope.blocks.length);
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

  emitIntelligentAction(payload: Record<string, any>, renderContext: MessageRenderContext): void {
    if(this.hooks.onIntelligentAction) {
      this.hooks.onIntelligentAction(payload, renderContext);
      return;
    }
    try {
      renderContext?.actions?.emit?.('tweb/intelligent-ui-action', payload);
    } catch {}
  }

  dispose(): void {
    if(this.disposed) return;
    this.disposed = true;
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
  private view: HtmlBlockView;
  private lastTrust: EnvelopeTrust | null = null;

  constructor(wrapper: HTMLElement, controller: EntryContext, block: EnvelopeHtmlBlock, renderContext: MessageRenderContext) {
    this.wrapper = wrapper;
    this.controller = controller;
    const trust = classifyHtmlTrust(renderContext, controller.getCurrentEnvelope(), block, controller.getTrustedHtmlBotIds());
    this.lastTrust = trust;
    this.view = new HtmlBlockView(block, trust, {
      getRenderContext: () => controller.getContext(),
      getMessageId: () => baseMessageIdOf(controller.getContext()),
      emitAction: (payload, ctx) => controller.emitIntelligentAction(payload, ctx),
      onDiagnostic: (diagnostic: HtmlBlockDiagnostic) => {
        controller.recordDiagnostic({
          kind: diagnostic.kind,
          message: diagnostic.message,
          blockId: diagnostic.blockId,
          detail: diagnostic.detail
        });
      }
    });
    wrapper.appendChild(this.view.node);
    this.wrapper.dataset.htmlTrust = trust.reason;
  }

  update(block: EnvelopeBlock, renderContext: MessageRenderContext, envelope: IntelligentEnvelope): void {
    if(block.kind !== 'html') return;
    const htmlBlock = block as EnvelopeHtmlBlock;
    const trust = classifyHtmlTrust(renderContext, envelope, htmlBlock, this.controller.getTrustedHtmlBotIds());
    if(trust.trusted !== (this.lastTrust?.trusted ?? false) || trust.reason !== this.lastTrust?.reason) {
      this.lastTrust = trust;
      this.wrapper.dataset.htmlTrust = trust.reason;
    }
    this.view.update(htmlBlock, trust);
  }

  dispose(): void {
    this.view.dispose();
  }
}

class A2uiEntry implements BlockEntry {
  readonly kind = 'a2ui' as const;
  readonly wrapper: HTMLElement;
  private controller: EntryContext;
  private body: HTMLElement;
  private header: HTMLElement | null = null;
  private errorEl: HTMLElement | null = null;
  private surface: A2UISurface | null = null;
  private surfaceId: string | null = null;
  private lastPayloadKey = '';
  private lastBlock: EnvelopeA2uiBlock | null = null;
  private disposed = false;

  constructor(wrapper: HTMLElement, controller: EntryContext, block: EnvelopeA2uiBlock, renderContext: MessageRenderContext) {
    this.wrapper = wrapper;
    this.controller = controller;
    this.body = createEl('div', 'iui-block__a2ui');
    wrapper.appendChild(this.body);
    this.applyBlock(block, renderContext, controller.getCurrentEnvelope());
  }

  private clearSurface(): void {
    if(!this.surface) return;
    const surface = this.surface;
    this.surface = null;
    this.surfaceId = null;
    this.lastPayloadKey = '';
    try {
      this.controller.getHooks().onSurfaceDisposed?.(surface);
    } catch {}
    try {
      surface.dispose();
    } catch {}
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

  private applyBlock(block: EnvelopeA2uiBlock, renderContext: MessageRenderContext, envelope: IntelligentEnvelope): void {
    if(this.disposed) return;
    const wrapped = isPlainObject(block.a2ui) ? block.a2ui : null;
    if(block.error || !wrapped) {
      this.clearSurface();
      this.lastBlock = block;
      this.renderStatus(block, block.error ?? 'A2UI 块格式无效');
      if(block.fallback) {
        let fallback = this.body.querySelector('[data-role="a2ui-fallback"]') as HTMLElement | null;
        if(!fallback) {
          fallback = createEl('div', 'iui-block__fallback');
          fallback.dataset.role = 'a2ui-fallback';
          this.body.appendChild(fallback);
        }
        fallback.textContent = block.fallback;
      } else {
        this.body.replaceChildren();
      }
      this.surfaceId = null;
      return;
    }
    const parsed = parseA2UIObject(wrapped);
    if(!parsed) {
      this.clearSurface();
      this.lastBlock = block;
      this.renderStatus(block, 'A2UI 块无有效消息（需要 surfaceId + messages/createSurface）');
      if(block.fallback) {
        const fallback = createEl('div', 'iui-block__fallback');
        fallback.dataset.role = 'a2ui-fallback';
        fallback.textContent = block.fallback;
        this.body.replaceChildren(fallback);
      } else {
        this.body.replaceChildren();
      }
      return;
    }
    const payloadKey = `${block.id}|${parsed.surfaceId}|${JSON.stringify(wrapped)}`;
    const fallback = this.body.querySelector('[data-role="a2ui-fallback"]');
    if(fallback) fallback.remove();
    this.renderStatus(block, null);
    if(this.surface && this.surfaceId === parsed.surfaceId) {
      if(this.lastBlock && this.lastBlock.a2ui === block.a2ui) {
        this.lastBlock = block;
        return;
      }
      this.lastBlock = block;
      if(this.lastPayloadKey === payloadKey) return;
      this.lastPayloadKey = payloadKey;
      this.surface.applyParsed(parsed);
      return;
    }
    // Different surfaceId or no surface yet: recreate the nested surface.
    this.clearSurface();
    this.lastBlock = block;
    this.lastPayloadKey = payloadKey;
    this.surfaceId = parsed.surfaceId;
    const baseId = baseMessageIdOf(renderContext);
    const blockMessageId = `${baseId}#${block.id}`;
    const hooks = this.controller.getHooks();
    const contextRef = () => this.controller.getContext();
    let surface: A2UISurface;
    surface = new A2UISurface({
      parsed,
      messageId: blockMessageId,
      peerId: renderContext.peerId ?? renderContext.message?.peerId,
      mid: renderContext.mid ?? renderContext.message?.mid,
      container: this.body,
      catalog: getCatalogDefinition(parsed.catalogId) ?? undefined,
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
        if(this.controller.getSendActionAsMessage() && ctxNow?.actions?.sendText) {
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

  update(block: EnvelopeBlock, renderContext: MessageRenderContext, envelope: IntelligentEnvelope): void {
    if(block.kind !== 'a2ui') return;
    this.applyBlock(block as EnvelopeA2uiBlock, renderContext, envelope);
  }

  dispose(): void {
    this.disposed = true;
    this.clearSurface();
    this.body.replaceChildren();
    this.wrapper.replaceChildren();
  }
}

const controllerByEnvelopeNode = new WeakMap<Node, EnvelopeControllerHandle>();

export function createEnvelopeController(
  renderContext: MessageRenderContext,
  envelope: IntelligentEnvelope,
  hooks: EnvelopeHooks,
  options: {sendActionAsMessage?: boolean; trustedHtmlBotIds?: readonly (string | number)[]} = {}
): EnvelopeControllerHandle {
  const controller = new EnvelopeController(renderContext, envelope, hooks, options);
  const handle: EnvelopeControllerHandle = {
    node: controller.node,
    update: (nextContext, nextEnvelope) => controller.update(nextContext, nextEnvelope),
    dispose: () => controller.dispose(),
    getDiagnostics: () => controller.getDiagnostics(),
    getCurrentEnvelope: () => controller.getCurrentEnvelope()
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

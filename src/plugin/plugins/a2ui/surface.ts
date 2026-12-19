/*
 * A2UI / Intelligent UI surface controller.
 *
 * Two rendering paths share one surface model and service API:
 * - legacy catalog `loom.basic.v1`: imperative DOM renderer with stable
 *   per-component-ID reconciliation (existing 10 components, M0 compatible).
 * - `intelligent.ui.v1`: Solid + Ark UI renderer loaded as a dynamic chunk
 *   (see ./intelligent/solidSurface.tsx), with reactive data binding.
 *
 * Both paths keep a base model (last server payload), a local draft model
 * (user edits) and a submitted snapshot separate, and persist the draft per
 * messageId + surfaceId (+ peer/mid/account when present) so scrolling a
 * message out and back restores state without cross-message leakage.
 */

import {
  BASIC_CATALOG,
  CATALOG_ID,
  getCatalogDefinition,
  INTELLIGENT_CATALOG_ID,
  INTELLIGENT_UI_CATALOG,
  isIntelligentCatalog,
  isSupportedCatalog,
  PROTOCOL_VERSION
} from './catalog';
import {
  cloneJson,
  getByPointer,
  hasByPointer,
  isPlainObject,
  mergeSurfaceState,
  reduceSurface,
  setByPointer,
  unescapePointer,
  type A2UISurfaceState,
  type ParsedA2UI
} from './protocol';
import {resolveDeep as resolveDeepDynamic, resolveValue as resolveValueDynamic, type EvalScope, type ResolveOptions} from './dynamic';
import {
  computeBudgetSummary,
  formatCopyTemplate,
  writeDerivedValues,
  type BudgetComputation
} from './intelligent/compute';
import {coerceTextFieldValue, isDeclaredNumericField} from './numeric';
import {
  buildSurfaceStateKey,
  createSubmissionId,
  loadSurfaceState,
  saveSurfaceState,
  type PersistedSurfaceState,
  type StructuredSubmission,
  type SurfaceScope
} from './stateStore';

export {coerceTextFieldValue, isDeclaredNumericField} from './numeric';

const MAX_DEPTH = 14;
const MAX_COMPONENTS = 90;
const ACTION_DEDUPE_MS = 800;
let surfaceInstanceSeq = 0;

function clampNumber(value: any, fallback: number, min: number, max: number): number {
  const number = Number(value);
  if(!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function textOf(value: any): string {
  if(value === null || value === undefined) return '';
  return String(value);
}

function appendChildren(node: Node, children: any[]): void {
  for(const child of children) {
    if(child === null || child === undefined || child === false) continue;
    if(Array.isArray(child)) appendChildren(node, child);
    else if(typeof child === 'string') node.appendChild(document.createTextNode(child));
    else if(child instanceof Node) node.appendChild(child);
  }
}

function el(tag: string, props: Record<string, any> = {}, ...children: any[]): HTMLElement {
  const node = document.createElement(tag);
  for(const [key, value] of Object.entries(props)) {
    if(value === null || value === undefined || value === false) continue;
    if(key === 'class') node.className = String(value);
    else if(key === 'dataset') {
      for(const [dataKey, dataValue] of Object.entries(value)) {
        if(dataValue !== null && dataValue !== undefined) node.dataset[dataKey] = String(dataValue);
      }
    } else if(key === 'style' && typeof value === 'object') {
      Object.assign(node.style, value);
    } else if(key === 'disabled') {
      (node as HTMLButtonElement).disabled = !!value;
    } else {
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }
  appendChildren(node, children);
  return node;
}

function safeStringify(value: any): string {
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return String(value);
  }
}

function bindingPath(value: any): string | null {
  if(isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, '@path') && typeof value['@path'] === 'string') {
    return value['@path'];
  }
  return null;
}

export type A2UIActionResult = {
  ok?: boolean;
  emit?: boolean;
  name?: string;
  context?: Record<string, any>;
  reason?: string;
  submissionId?: string;
};

export type HostActionPayload = {
  eventId: string;
  host: string;
  actionId?: string;
  surfaceId: string;
  catalogId?: string | null;
  messageId?: string;
  context: Record<string, any>;
  text?: string;
  at: number;
  origin: string;
};

export type A2UISurfaceOptions = {
  parsed: ParsedA2UI;
  /** M2 committed dataModels overlay used as base instead of createSurface.dataModel. */
  baseDataModel?: any;
  messageId?: string;
  peerId?: string | number;
  mid?: string | number;
  scope?: Partial<SurfaceScope>;
  container: HTMLElement;
  catalog?: Record<string, any> | Record<string, any>[];
  onAction?: (
    surface: A2UISurface,
    name: string,
    context: Record<string, any>,
    meta: Record<string, any>
  ) => A2UIActionResult | void;
  onSubmission?: (submission: StructuredSubmission, surface: A2UISurface) => void;
  onHostAction?: (payload: HostActionPayload, surface: A2UISurface) => void;
};

type LegacyEntry = {
  typeKey: string;
  node: HTMLElement;
  update: (spec: Record<string, any>, depth: number, seen: Set<string>) => void;
};

export class A2UISurface {
  parsed: ParsedA2UI;
  messageId?: string;
  peerId?: string | number;
  mid?: string | number;
  container: HTMLElement;
  catalog: Record<string, any>;
  onAction?: A2UISurfaceOptions['onAction'];
  onSubmission?: A2UISurfaceOptions['onSubmission'];
  onHostAction?: A2UISurfaceOptions['onHostAction'];
  surfaceId: string;
  catalogId: string | null;
  components: Map<string, any>;
  /** Live draft data model (what inputs bind to). */
  dataModel: any;
  /** Last server/base data model; local draft overlays on top of this. */
  baseDataModel: any;
  deleted: boolean;
  supportedCatalog: boolean;
  rootEl: HTMLElement | null = null;
  renderCount = 0;
  instanceId: number;
  scopeKey: string;
  scope: SurfaceScope;
  revision = 0;
  contentVersion = 1;
  dirtyPaths = new Set<string>();
  numericFields = new Map<string, boolean>();
  lastSubmittedModel: any = null;
  lastSubmission: StructuredSubmission | null = null;
  submissions: StructuredSubmission[] = [];
  hostEvents: HostActionPayload[] = [];
  derivedCache = new Map<string, BudgetComputation>();
  conflicts: string[] = [];
  diagnostics: Array<{kind: string; message: string; expr?: string; at: number}> = [];
  private diagnosticKeys = new Set<string>();
  disposed = false;
  /** Whether this surface uses the Solid + Ark UI dynamic layer. */
  intelligent: boolean;

  private listeners = new Set<() => void>();
  private lastRaw?: string;
  private lastTrigger?: {sig: string; at: number};
  private legacyNodes = new Map<string, LegacyEntry>();
  private legacyRootWrap: HTMLElement | null = null;
  private legacyBody: HTMLElement | null = null;
  private legacyChrome: HTMLElement | null = null;
  private intelligentMountEl: HTMLElement | null = null;
  private intelligentDispose?: () => void;
  private intelligentLoading = false;
  private intelligentLoaded = false;
  private intelligentError: string | null = null;

  constructor(options: A2UISurfaceOptions) {
    this.parsed = options.parsed;
    this.messageId = options.messageId;
    this.peerId = options.peerId;
    this.mid = options.mid;
    this.instanceId = ++surfaceInstanceSeq;
    this.container = options.container;
    this.onAction = options.onAction;
    this.onSubmission = options.onSubmission;
    this.onHostAction = options.onHostAction;

    const messageParts = typeof options.messageId === 'string' ? options.messageId.split(':') : [];
    const peerId = options.peerId ?? options.scope?.peerId ?? messageParts[0];
    const mid = options.mid ?? options.scope?.mid ?? messageParts[1];
    this.scope = {
      accountId: options.scope?.accountId,
      botId: options.scope?.botId,
      peerId,
      mid,
      messageId: options.scope?.messageId ?? options.messageId,
      surfaceId: options.parsed.surfaceId
    };
    this.scopeKey = buildSurfaceStateKey(this.scope);

    const reduced = reduceSurface(options.parsed);
    this.surfaceId = options.parsed.surfaceId;
    this.catalogId = reduced.catalogId || options.parsed.catalogId || null;
    this.intelligent = isIntelligentCatalog(this.catalogId);
    this.catalog = options.catalog ?? (this.intelligent ? INTELLIGENT_UI_CATALOG : BASIC_CATALOG);
    this.components = reduced.components;
    const initialBase = options.baseDataModel !== undefined && isPlainObject(options.baseDataModel) ?
      cloneJson(options.baseDataModel) :
      cloneJson(reduced.dataModel);
    this.baseDataModel = cloneJson(initialBase);
    this.dataModel = cloneJson(initialBase);
    this.deleted = reduced.deleted;
    this.supportedCatalog = isSupportedCatalog(this.catalogId);
    this.lastRaw = options.parsed.raw;

    this.restorePersisted();
    this.normalizeNumericBindings();
    this.recomputeDerived();
    this.render();
  }

  /* ----------------------------- persistence ----------------------------- */

  private restorePersisted(): void {
    const persisted = loadSurfaceState(this.scopeKey);
    if(!persisted) return;
    if(Array.isArray(persisted.dirtyPaths)) {
      for(const path of persisted.dirtyPaths) {
        if(typeof path !== 'string') continue;
        if(hasByPointer(persisted.draftModel, path)) {
          setByPointer(this.dataModel, path, cloneJson(getByPointer(persisted.draftModel, path)));
          this.dirtyPaths.add(path);
        }
      }
    }
    if(Array.isArray(persisted.numericFields)) {
      for(const key of persisted.numericFields) {
        if(typeof key === 'string') this.numericFields.set(key, true);
      }
    }
    if(persisted.submittedModel !== undefined) this.lastSubmittedModel = cloneJson(persisted.submittedModel);
    if(persisted.lastSubmission) {
      this.lastSubmission = persisted.lastSubmission;
      if(persisted.lastSubmission.surfaceId === this.surfaceId) this.submissions = [persisted.lastSubmission];
    }
  }

  persist(): void {
    if(this.disposed) return;
    const state: PersistedSurfaceState = {
      schema: 1,
      surfaceId: this.surfaceId,
      messageId: this.messageId,
      draftModel: cloneJson(this.dataModel),
      dirtyPaths: [...this.dirtyPaths],
      numericFields: [...this.numericFields.entries()].filter(([, value]) => value).map(([key]) => key),
      submittedModel: this.lastSubmittedModel === null ? undefined : cloneJson(this.lastSubmittedModel),
      lastSubmission: this.lastSubmission,
      updatedAt: Date.now()
    };
    saveSurfaceState(this.scopeKey, state);
  }

  /* ----------------------------- reactive model ----------------------------- */

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getRevision(): number {
    return this.revision;
  }

  private notify(): void {
    this.revision += 1;
    for(const listener of [...this.listeners]) {
      try {
        listener();
      } catch(error) {
        console.error('[a2ui] surface listener failed', error);
      }
    }
  }

  getComponent(id: string): any | undefined {
    return this.components.get(id);
  }

  getDerived(componentId: string): BudgetComputation | undefined {
    return this.derivedCache.get(componentId);
  }

  recordDiagnostic(diagnostic: {kind: string; message: string; expr?: string}): void {
    if(!diagnostic || typeof diagnostic.message !== 'string') return;
    const key = `${diagnostic.kind}|${diagnostic.expr ?? ''}|${diagnostic.message}`;
    if(this.diagnosticKeys.has(key)) return;
    this.diagnosticKeys.add(key);
    if(this.diagnostics.length >= 40) return;
    this.diagnostics.push({
      kind: String(diagnostic.kind ?? 'dynamic'),
      message: diagnostic.message,
      expr: diagnostic.expr,
      at: Date.now()
    });
  }

  getDiagnostics(): Array<{kind: string; message: string; expr?: string; at: number}> {
    return this.diagnostics.map((entry) => ({...entry}));
  }

  private resolveOptions(scope?: EvalScope): ResolveOptions {
    const hasScope = !!scope && (scope.hasItem === true || scope.item !== undefined || scope.index !== undefined || scope.key !== undefined);
    const normalized = hasScope ? {...scope, hasItem: true} : undefined;
    return {
      scope: normalized,
      onDiagnostic: (diagnostic) => this.recordDiagnostic(diagnostic)
    };
  }

  resolveValue(value: any, scope?: EvalScope): any {
    return resolveValueDynamic(value, this.dataModel, this.resolveOptions(scope));
  }

  resolveDeep(value: any, scope?: EvalScope): any {
    return resolveDeepDynamic(value, this.dataModel, this.resolveOptions(scope));
  }

  /** Resolve an arbitrary component `visible` DynamicBoolean prop (default true). */
  isVisible(spec: Record<string, any> | null | undefined, scope?: EvalScope): boolean {
    if(!isPlainObject(spec) || !Object.prototype.hasOwnProperty.call(spec, 'visible') || spec.visible === undefined) return true;
    return Boolean(this.resolveValue(spec.visible, scope));
  }

  private recomputeDerived(): void {
    this.derivedCache.clear();
    for(const [id, spec] of this.components) {
      if(!isPlainObject(spec) || spec.component !== 'BudgetSummary') continue;
      const computation = computeBudgetSummary(spec, this.dataModel);
      this.derivedCache.set(id, computation);
      writeDerivedValues(spec, computation, this.dataModel);
    }
  }

  /**
   * Explicitly numeric TextFields normalize a numeric-looking initial string
   * once so "submitted without editing" and "edited then submitted" agree.
   */
  private normalizeNumericBindings(): void {
    for(const [id, spec] of this.components) {
      if(!isPlainObject(spec) || spec.component !== 'TextField') continue;
      const path = bindingPath(spec.value);
      const raw = path ? getByPointer(this.dataModel, path) : this.resolveValue(spec.value);
      const numeric = this.resolveNumericFieldIntent(id, path, spec, raw);
      if(!numeric || !path || typeof raw !== 'string') continue;
      const normalized = coerceTextFieldValue(raw, true);
      if(typeof normalized === 'number') setByPointer(this.dataModel, path, normalized);
    }
  }

  resolveNumericFieldIntent(id: string, binding: string | null | undefined, spec: Record<string, any>, rawValue: any): boolean {
    const key = `${id}:${binding ?? ''}`;
    if(this.numericFields.has(key)) return this.numericFields.get(key) === true;
    const numeric = typeof rawValue === 'number' || isDeclaredNumericField(spec);
    this.numericFields.set(key, numeric);
    return numeric;
  }

  /* ----------------------------- data mutations ----------------------------- */

  private markDirty(path: string): void {
    if(path === '' || path === '/') {
      this.dirtyPaths.add('');
      return;
    }
    this.dirtyPaths.add(path);
  }

  private afterDraftChange(): void {
    this.recomputeDerived();
    if(this.intelligent) {
      this.notify();
    } else {
      this.syncLegacy();
      this.notify();
    }
    this.persist();
  }

  setDraftValue(path: string, value: any, options: {dirty?: boolean} = {}): this {
    if(path === '' || path === '/') {
      if(isPlainObject(value)) this.dataModel = cloneJson(value);
      else this.dataModel = value;
    } else {
      setByPointer(this.dataModel, path, cloneJson(value));
    }
    if(options.dirty !== false) this.markDirty(path);
    this.afterDraftChange();
    return this;
  }

  update(patch: Record<string, any>): this {
    if(!patch || typeof patch !== 'object') return this;
    for(const [path, value] of Object.entries(patch)) {
      if(path === '' || path === '/') {
        if(isPlainObject(value)) this.dataModel = cloneJson(value);
        else this.dataModel = value;
        this.markDirty('');
      } else {
        setByPointer(this.dataModel, path, cloneJson(value));
        this.markDirty(path);
      }
    }
    this.afterDraftChange();
    return this;
  }

  setData(path: string, value: any): this {
    return this.update({[path]: value});
  }

  getData(path = ''): any {
    return getByPointer(this.dataModel, path);
  }

  getBaseData(path = ''): any {
    return getByPointer(this.baseDataModel, path);
  }

  /** Merge a new payload for the same message/surface without remounting. */
  applyParsed(parsed: ParsedA2UI, options: {baseDataModel?: any} = {}): this {
    if(this.disposed) return this;
    if(parsed.raw === this.lastRaw) return this;
    const previous: A2UISurfaceState = {
      surfaceId: this.surfaceId,
      catalogId: this.catalogId,
      components: this.components,
      dataModel: this.baseDataModel,
      deleted: this.deleted
    };
    const next = mergeSurfaceState(previous, parsed);
    const nextCatalogId = next.catalogId || parsed.catalogId || null;
    const wasIntelligent = this.intelligent;
    this.parsed = parsed;
    this.lastRaw = parsed.raw;
    this.catalogId = nextCatalogId;
    this.intelligent = isIntelligentCatalog(this.catalogId);
    this.catalog = this.intelligent ? INTELLIGENT_UI_CATALOG : BASIC_CATALOG;
    this.supportedCatalog = isSupportedCatalog(this.catalogId);
    this.components = next.components;
    this.deleted = next.deleted;
    this.contentVersion += 1;

    const oldDraft = this.dataModel;
    const nextBase = options.baseDataModel !== undefined && isPlainObject(options.baseDataModel) ?
      cloneJson(options.baseDataModel) :
      cloneJson(next.dataModel);
    const newDraft = cloneJson(nextBase);
    for(const path of [...this.dirtyPaths]) {
      if(path === '' || path === '/') continue;
      if(hasByPointer(oldDraft, path)) {
        setByPointer(newDraft, path, cloneJson(getByPointer(oldDraft, path)));
      } else {
        this.dirtyPaths.delete(path);
      }
    }
    this.baseDataModel = cloneJson(nextBase);
    this.dataModel = newDraft;
    this.normalizeNumericBindings();
    this.recomputeDerived();

    if(wasIntelligent !== this.intelligent) {
      // Catalog family changed: old renderer nodes are no longer valid.
      this.legacyNodes.clear();
      this.legacyRootWrap = null;
      this.disposeIntelligentLayer();
    }
    this.syncShell();
    if(this.intelligent) {
      this.notify();
    } else {
      this.syncLegacy();
      this.notify();
    }
    this.persist();
    return this;
  }

  /* ----------------------------- M2 server model ----------------------------- */

  getConflicts(): string[] {
    return [...this.conflicts];
  }

  /**
   * Replace the committed base dataModel (M2 dataModels overlay / snapshot /
   * updateDataModel) while preserving local dirty drafts and focus. Server
   * changes to a dirty path are recorded in `conflicts`; the local draft value
   * always wins until the user submits/resets.
   */
  applyServerBase(nextBaseInput: any): boolean {
    if(!isPlainObject(nextBaseInput)) {
      this.recordDiagnostic({kind: 'm2', message: 'dataModel 覆盖层不是对象，已忽略'});
      return false;
    }
    const previousBase = this.baseDataModel;
    const oldDraft = this.dataModel;
    const nextBase = cloneJson(nextBaseInput);
    const conflicts: string[] = [];
    if(this.dirtyPaths.has('') || this.dirtyPaths.has('/')) {
      if(safeStringify(previousBase) !== safeStringify(nextBase)) conflicts.push('/');
      this.baseDataModel = nextBase;
      this.dataModel = cloneJson(oldDraft);
    } else {
      const nextDraft = cloneJson(nextBase);
      for(const path of [...this.dirtyPaths]) {
        if(path === '' || path === '/') continue;
        if(hasByPointer(oldDraft, path)) {
          const draftValue = getByPointer(oldDraft, path);
          setByPointer(nextDraft, path, cloneJson(draftValue));
          const oldBaseValue = getByPointer(previousBase, path);
          const serverValue = getByPointer(nextBase, path);
          if(safeStringify(oldBaseValue) !== safeStringify(serverValue) &&
            safeStringify(draftValue) !== safeStringify(serverValue)) {
            conflicts.push(path);
          }
        } else {
          this.dirtyPaths.delete(path);
        }
      }
      this.baseDataModel = nextBase;
      this.dataModel = nextDraft;
    }
    this.conflicts = conflicts;
    this.recomputeDerived();
    if(this.intelligent) this.notify();
    else {
      this.syncLegacy();
      this.notify();
    }
    this.persist();
    return true;
  }

  /** Replace base from a full committed dataModel object. */
  applyServerDataModel(dataModel: any): boolean {
    return this.applyServerBase(dataModel);
  }

  /** Apply M2 updateDataModel JSON Pointer ops to the committed base only. */
  applyServerDataModelOps(ops: any[]): boolean {
    if(!Array.isArray(ops)) return false;
    const nextBase = cloneJson(this.baseDataModel ?? {});
    let applied = 0;
    for(const op of ops) {
      if(!isPlainObject(op) || typeof op.path !== 'string' || !op.path.startsWith('/')) {
        this.recordDiagnostic({kind: 'm2', message: 'updateDataModel op 路径非法，已忽略'});
        continue;
      }
      if(!Object.prototype.hasOwnProperty.call(op, 'value')) {
        this.recordDiagnostic({kind: 'm2', message: `updateDataModel op 缺少 value：${op.path}`});
        continue;
      }
      const segments = op.path.slice(1).split('/').map(unescapePointer);
      if(segments.some((segment) => segment === '__proto__' || segment === 'constructor' || segment === 'prototype')) {
        this.recordDiagnostic({kind: 'm2', message: `拒绝不安全的 JSON Pointer：${op.path}`});
        continue;
      }
      setByPointer(nextBase, op.path, cloneJson(op.value));
      applied += 1;
    }
    if(applied === 0) return false;
    return this.applyServerBase(nextBase);
  }

  /**
   * Ack success: mark this submission as committed and clear only the dirty
   * paths that were part of the submission and have not changed since.
   */
  acknowledgeSubmission(submissionId: string, snapshotOverride?: any): boolean {
    const submission = this.submissions.find((entry) => entry.submissionId === submissionId) ??
      (this.lastSubmission?.submissionId === submissionId ? this.lastSubmission : null);
    if(!submission) return false;
    const snapshot = snapshotOverride !== undefined ? cloneJson(snapshotOverride) : cloneJson(submission.snapshot);
    this.lastSubmittedModel = snapshot;
    const dirty = Array.isArray(submission.dirtyPaths) ? submission.dirtyPaths : [...this.dirtyPaths];
    for(const path of dirty) {
      if(path === '' || path === '/') {
        if(safeStringify(this.dataModel) === safeStringify(snapshot)) this.dirtyPaths.clear();
        continue;
      }
      if(!this.dirtyPaths.has(path)) continue;
      const current = getByPointer(this.dataModel, path);
      const submitted = getByPointer(snapshot, path);
      if(safeStringify(current) === safeStringify(submitted)) this.dirtyPaths.delete(path);
    }
    this.persist();
    return true;
  }

  /* ----------------------------- actions ----------------------------- */

  triggerAction(name: string, context: Record<string, any> = {}, meta: Record<string, any> = {}): A2UIActionResult {
    if(!name) return {ok: false, emit: false, reason: 'missing-action'};
    const now = Date.now();
    const sig = `${name}|${safeStringify(context)}`;
    if(this.lastTrigger && this.lastTrigger.sig === sig && now - this.lastTrigger.at < ACTION_DEDUPE_MS) {
      return {ok: true, emit: false, name, context, reason: 'duplicate', submissionId: this.lastTrigger.sig ? this.lastSubmission?.submissionId : undefined};
    }
    this.lastTrigger = {sig, at: now};

    const snapshot = cloneJson(this.dataModel);
    this.lastSubmittedModel = snapshot;
    const submission: StructuredSubmission = {
      submissionId: createSubmissionId(),
      surfaceId: this.surfaceId,
      catalogId: this.catalogId,
      messageId: this.messageId,
      action: name,
      context: cloneJson(context),
      snapshot,
      version: this.contentVersion,
      origin: String(meta?.origin ?? 'user'),
      at: now,
      dirtyPaths: [...this.dirtyPaths]
    };
    this.lastSubmission = submission;
    this.submissions.push(submission);
    if(this.submissions.length > 25) this.submissions.shift();
    try {
      this.onSubmission?.(submission, this);
    } catch(error) {
      console.error('[a2ui] submission hook failed', error);
    }
    this.persist();

    if(!this.onAction) return {ok: true, emit: false, context, submissionId: submission.submissionId};
    try {
      const result = this.onAction(this, name, context, {...meta, submission});
      const base = result && typeof result === 'object' ? result : {ok: true, emit: true};
      return {...base, name, context, submissionId: base.submissionId ?? submission.submissionId};
    } catch(error) {
      console.error(`[a2ui] action "${name}" failed`, error);
      return {ok: false, emit: false, reason: String(error), submissionId: submission.submissionId};
    }
  }

  async triggerHostAction(
    action: Record<string, any>,
    context: Record<string, any> = {},
    meta: Record<string, any> = {}
  ): Promise<{ok: boolean; host: string; text?: string; copied?: boolean; eventId: string}> {
    const host = typeof action?.host === 'string' ? action.host : '';
    const eventId = `host_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    let text: string | undefined;
    let copied: boolean | undefined;
    if(host === 'copy') {
      text = typeof action.template === 'string' ?
        formatCopyTemplate(action.template, context) :
        safeStringify(context);
      copied = await copyTextToClipboard(text);
    }
    const payload: HostActionPayload = {
      eventId,
      host,
      actionId: typeof meta?.actionId === 'string' ? meta.actionId : undefined,
      surfaceId: this.surfaceId,
      catalogId: this.catalogId,
      messageId: this.messageId,
      context: cloneJson(context),
      text,
      at: Date.now(),
      origin: String(meta?.origin ?? 'user')
    };
    this.hostEvents.push(payload);
    if(this.hostEvents.length > 25) this.hostEvents.shift();
    try {
      this.onHostAction?.(payload, this);
    } catch(error) {
      console.error('[a2ui] host action hook failed', error);
    }
    return {ok: true, host, text, copied, eventId};
  }

  /* ----------------------------- rendering ----------------------------- */

  private ensureSkeleton(): void {
    if(this.rootEl && this.rootEl.parentNode === this.container) return;
    const surface = el('div', {
      class: 'a2ui-surface',
      dataset: {
        surfaceId: this.surfaceId,
        catalogId: this.catalogId || CATALOG_ID,
        protocol: PROTOCOL_VERSION,
        intelligent: this.intelligent ? '1' : '0'
      }
    });
    const chrome = el(
      'div',
      {class: 'a2ui-chrome'},
      el('span', {class: 'a2ui-mark'}, this.intelligent ? 'Intelligent UI' : 'A2UI'),
      el('code', {class: 'a2ui-chrome__id'}, this.surfaceId),
      el('span', {class: 'a2ui-chrome__live'}, el('i'), this.catalogId || CATALOG_ID)
    );
    const body = el('div', {class: 'a2ui-body'});
    surface.append(chrome, body);
    this.rootEl = surface;
    this.legacyChrome = chrome;
    this.legacyBody = body;
    this.container.replaceChildren(surface);
  }

  private syncShell(): void {
    this.ensureSkeleton();
    if(!this.rootEl) return;
    this.rootEl.dataset.surfaceId = this.surfaceId;
    this.rootEl.dataset.catalogId = this.catalogId || CATALOG_ID;
    this.rootEl.dataset.intelligent = this.intelligent ? '1' : '0';
    const live = this.legacyChrome?.querySelector('.a2ui-chrome__live');
    if(live) live.lastChild && (live.lastChild.textContent = this.catalogId || CATALOG_ID);
  }

  render(): void {
    if(!this.container || this.disposed) return;
    this.syncShell();
    if(this.intelligent) this.syncIntelligent();
    else this.syncLegacy();
  }

  private errorCard(message: string): HTMLElement {
    return el('div', {class: 'a2ui-error'}, el('span', {}, '⚠'), el('span', {}, message));
  }

  /** Show a top-level error/deleted state inside the surface body. */
  private renderBodyMessage(message: string): void {
    this.ensureSkeleton();
    if(!this.legacyBody) return;
    this.legacyBody.replaceChildren(this.errorCard(message));
    this.legacyRootWrap = null;
    this.legacyNodes.clear();
  }

  /* ----------------------------- legacy DOM renderer ----------------------------- */

  private syncLegacy(): void {
    this.ensureSkeleton();
    if(!this.legacyBody) return;
    if(this.deleted) {
      this.renderBodyMessage('Surface 已删除 (deleteSurface)');
      return;
    }
    if(!this.supportedCatalog) {
      this.renderBodyMessage(`未支持的 Catalog：${this.catalogId}（本插件实现 ${CATALOG_ID} / ${INTELLIGENT_CATALOG_ID}）`);
      return;
    }
    if(!this.components.has('root')) {
      this.renderBodyMessage('无效 Surface：缺少 id 为 "root" 的根组件');
      return;
    }
    if(!this.legacyRootWrap) {
      this.legacyRootWrap = el('div', {class: 'a2ui-root'});
      this.legacyBody.replaceChildren(this.legacyRootWrap);
    }
    this.renderCount = 0;
    const rootNode = this.syncLegacyNode('root', 0, new Set());
    if(rootNode) {
      if(rootNode.parentNode !== this.legacyRootWrap) {
        this.legacyRootWrap.replaceChildren(rootNode);
      } else if(this.legacyRootWrap.childNodes.length !== 1) {
        this.legacyRootWrap.replaceChildren(rootNode);
      }
    } else {
      this.legacyRootWrap.replaceChildren();
    }
  }

  private reconcileLegacyChildren(container: HTMLElement, spec: Record<string, any>, depth: number, seen: Set<string>): void {
    const desired: Node[] = [];
    if(Array.isArray(spec.children)) {
      for(const childId of spec.children) {
        if(typeof childId !== 'string') continue;
        if(depth + 1 > MAX_DEPTH) {
          desired.push(this.errorCard('组件嵌套超过深度上限'));
          break;
        }
        if(this.renderCount >= MAX_COMPONENTS) {
          desired.push(this.errorCard('组件数量超过上限'));
          break;
        }
        const node = this.syncLegacyNode(childId, depth + 1, seen);
        if(node) desired.push(node);
      }
    }
    // Reuse existing DOM nodes (keyed by component id) and only insert/remove
    // the delta, so focus, selection, input values and scroll stay intact.
    for(let i = 0; i < desired.length; i++) {
      const node = desired[i];
      const current = container.childNodes[i] ?? null;
      if(current !== node) container.insertBefore(node, current);
    }
    while(container.childNodes.length > desired.length) {
      container.removeChild(container.lastChild!);
    }
  }

  private syncLegacyNode(id: string, depth: number, seen: Set<string>): HTMLElement | null {
    if(this.renderCount >= MAX_COMPONENTS) return this.errorCard('组件数量超过上限');
    const spec = this.components.get(id);
    if(!spec) return this.errorCard(`缺少子组件：${id}`);
    if(seen.has(id)) return this.errorCard(`检测到循环引用：${id}`);
    if(!this.isVisible(spec)) return null;
    const type = spec.component;
    const definition = this.catalog.components?.[type];
    if(!definition) return this.errorCard(`未注册组件：${String(type)}`);

    this.renderCount += 1;
    const nextSeen = new Set(seen);
    nextSeen.add(id);

    const typeKey = `${type}:${type === 'Heading' ? clampNumber(spec.level, 2, 1, 3) : ''}`;
    let entry = this.legacyNodes.get(id);
    if(!entry || entry.typeKey !== typeKey) {
      entry = this.createLegacyEntry(id, type, typeKey, spec);
      this.legacyNodes.set(id, entry);
    }
    entry.update(spec, depth, nextSeen);
    return entry.node;
  }

  private createLegacyEntry(id: string, type: string, typeKey: string, initialSpec: Record<string, any>): LegacyEntry {
    const self = this;
    const fieldId = `a2ui-${this.messageId ?? `m${this.instanceId}`}-${id}`;

    if(type === 'Column' || type === 'Row' || type === 'Card') {
      const tagClass = type === 'Column' ? 'a2ui-col' : (type === 'Row' ? 'a2ui-row' : 'a2ui-card');
      const node = el('div', {class: tagClass, dataset: {component: type}});
      return {
        typeKey, node,
        update: (spec, depth, seen) => {
          if(type === 'Column') {
            node.className = 'a2ui-col';
            node.style.gap = `${clampNumber(spec.gap, 8, 0, 32)}px`;
          } else if(type === 'Row') {
            const justify = ['start', 'center', 'between', 'end'].includes(spec.justify) ? spec.justify : 'start';
            node.className = `a2ui-row a2ui-row--${justify}`;
            node.style.gap = `${clampNumber(spec.gap, 8, 0, 32)}px`;
          } else {
            node.className = `a2ui-card${spec.variant === 'soft' ? ' a2ui-card--soft' : ''}`;
          }
          self.reconcileLegacyChildren(node, spec, depth, seen);
        }
      };
    }

    if(type === 'Heading') {
      const level = clampNumber(initialSpec.level, 2, 1, 3);
      const node = el(`h${level}`, {class: 'a2ui-heading', dataset: {component: 'Heading'}});
      return {
        typeKey, node,
        update: (spec) => {
          const value = textOf(self.resolveValue(spec.text));
          node.textContent = value;
          node.style.display = value ? '' : 'none';
        }
      };
    }

    if(type === 'Text') {
      const node = el('div', {class: 'a2ui-text', dataset: {component: 'Text'}});
      return {
        typeKey, node,
        update: (spec) => {
          const value = textOf(self.resolveValue(spec.text));
          const prefix = textOf(self.resolveValue(spec.prefix));
          const suffix = textOf(self.resolveValue(spec.suffix));
          const full = value ? `${prefix}${value}${suffix}` : '';
          const toneValue = self.resolveValue(spec.tone);
          const tone = ['muted', 'accent', 'success', 'warning', 'danger'].includes(toneValue) ? ` a2ui-text--${toneValue}` : '';
          const size = spec.size === 'caption' ? ' a2ui-text--caption' : '';
          node.className = `a2ui-text${tone}${size}${spec.bold ? ' a2ui-text--bold' : ''}${spec.mono ? ' a2ui-text--mono' : ''}`;
          node.textContent = full;
          node.style.display = full ? '' : 'none';
        }
      };
    }

    if(type === 'Badge') {
      const node = el('span', {class: 'a2ui-badge', dataset: {component: 'Badge'}});
      return {
        typeKey, node,
        update: (spec) => {
          const value = textOf(self.resolveValue(spec.text));
          const toneValue = self.resolveValue(spec.tone);
          const tone = ['accent', 'success', 'warning', 'danger'].includes(toneValue) ? ` a2ui-badge--${toneValue}` : '';
          node.className = `a2ui-badge${tone}`;
          node.textContent = value;
          node.style.display = value ? '' : 'none';
        }
      };
    }

    if(type === 'Button') {
      const node = el('button', {
        type: 'button',
        class: 'a2ui-btn a2ui-btn--primary',
        dataset: {action: 'none', component: 'Button'}
      }) as HTMLButtonElement;
      node.addEventListener('click', () => {
        if(node.disabled) return;
        const specNow = self.components.get(id);
        if(!specNow) return;
        const rawAction = isPlainObject(specNow.action) ? specNow.action : null;
        if(!rawAction) return;
        if(typeof rawAction.host === 'string' && rawAction.host) {
          const context = self.resolveDeep(rawAction.context || {});
          void self.triggerHostAction(rawAction, context, {origin: 'user', actionId: id});
          return;
        }
        const action = isPlainObject(rawAction.event) ? rawAction.event : rawAction;
        const eventName = typeof action?.name === 'string' ? action.name : undefined;
        if(!eventName) return;
        const context = self.resolveDeep(action?.context || {});
        self.triggerAction(eventName, context, {origin: 'user', actionId: id});
      });
      return {
        typeKey, node,
        update: (spec) => {
          const value = textOf(self.resolveValue(spec.text)) || '继续';
          const rawAction = isPlainObject(spec.action) ? spec.action : null;
          const isHost = !!rawAction && typeof rawAction.host === 'string' && !!rawAction.host;
          const action = rawAction && isPlainObject(rawAction.event) ? rawAction.event : rawAction;
          const eventName = isHost ? `host:${rawAction!.host}` : (typeof action?.name === 'string' ? action.name : undefined);
          const variant = ['tonal', 'danger', 'text'].includes(spec.variant) ? spec.variant : 'primary';
          const disabled = Boolean(self.resolveValue(spec.disabled)) || !eventName;
          node.className = `a2ui-btn a2ui-btn--${variant}`;
          node.dataset.action = eventName || 'none';
          node.disabled = disabled;
          node.textContent = value;
        }
      };
    }

    if(type === 'TextField') {
      const labelEl = el('span', {class: 'a2ui-field__label'});
      const input = el('input', {
        class: 'a2ui-input',
        id: fieldId,
        type: 'text',
        autocomplete: 'off',
        spellcheck: 'false',
        'data-field': id
      }) as HTMLInputElement;
      const node = el('label', {class: 'a2ui-field', for: fieldId, dataset: {component: 'TextField'}}, labelEl, input);
      let binding: string | null = null;
      let numeric = false;
      input.addEventListener('input', () => {
        if(!binding) return;
        self.setDraftValue(binding, coerceTextFieldValue(input.value, numeric), {dirty: true});
      });
      return {
        typeKey, node,
        update: (spec) => {
          binding = bindingPath(spec.value);
          const rawValue = binding ? getByPointer(self.dataModel, binding) : self.resolveValue(spec.value);
          numeric = self.resolveNumericFieldIntent(id, binding, spec, rawValue);
          let display = rawValue;
          if(binding && numeric && typeof rawValue === 'string') {
            const normalized = coerceTextFieldValue(rawValue, true);
            if(typeof normalized === 'number') {
              setByPointer(self.dataModel, binding, normalized);
              display = normalized;
            }
          }
          labelEl.textContent = spec.label ? String(spec.label) : '';
          labelEl.style.display = spec.label ? '' : 'none';
          input.placeholder = spec.placeholder ? String(spec.placeholder) : '';
          if(spec.inputMode) input.setAttribute('inputmode', String(spec.inputMode));
          else input.removeAttribute('inputmode');
          if(spec.maxLength != null) input.maxLength = clampNumber(spec.maxLength, 120, 1, 500);
          else input.removeAttribute('maxlength');
          input.disabled = spec.disabled === true;
          if(binding) input.dataset.bindPath = binding;
          else delete input.dataset.bindPath;
          const nextValue = display === null || display === undefined ? '' : String(display);
          if(document.activeElement !== input && input.value !== nextValue) {
            input.value = nextValue;
          }
        }
      };
    }

    if(type === 'Divider') {
      const node = el('div', {class: 'a2ui-divider', role: 'separator', dataset: {component: 'Divider'}});
      return {typeKey, node, update: () => {}};
    }

    if(type === 'Progress') {
      const labelEl = el('span', {class: 'a2ui-progress__label'});
      const valueEl = el('span', {class: 'a2ui-progress__value'});
      const fill = el('div', {class: 'a2ui-progress__fill'});
      const track = el('div', {class: 'a2ui-progress__track'}, fill);
      const head = el('div', {class: 'a2ui-progress__head'}, labelEl, valueEl);
      const node = el('div', {
        class: 'a2ui-progress',
        role: 'progressbar',
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        dataset: {component: 'Progress'}
      }, head, track);
      return {
        typeKey, node,
        update: (spec) => {
          const raw = Number(self.resolveValue(spec.value));
          const value = Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 0;
          const label = textOf(self.resolveValue(spec.label));
          const showValue = spec.showValue !== false;
          labelEl.textContent = label;
          valueEl.textContent = `${Math.round(value)}%`;
          head.style.display = (label || showValue) ? '' : 'none';
          valueEl.style.display = showValue ? '' : 'none';
          node.setAttribute('aria-valuenow', String(Math.round(value)));
          node.setAttribute('aria-label', label || '进度');
          node.dataset.progressValue = String(Math.round(value));
          fill.style.width = `${value}%`;
        }
      };
    }

    const node = this.errorCard(`未实现的组件：${String(type)}`);
    return {typeKey, node, update: () => {}};
  }

  /* ----------------------------- intelligent Solid layer ----------------------------- */

  private syncIntelligent(): void {
    this.ensureSkeleton();
    if(!this.legacyBody) return;
    if(this.deleted) {
      this.disposeIntelligentLayer();
      this.renderBodyMessage('Surface 已删除 (deleteSurface)');
      return;
    }
    if(!this.supportedCatalog) {
      this.renderBodyMessage(`未支持的 Catalog：${this.catalogId}（本插件实现 ${CATALOG_ID} / ${INTELLIGENT_CATALOG_ID}）`);
      return;
    }
    if(!this.components.has('root')) {
      this.disposeIntelligentLayer();
      this.renderBodyMessage('无效 Surface：缺少 id 为 "root" 的根组件');
      return;
    }
    if(this.intelligentError) {
      this.renderBodyMessage(`Intelligent UI 加载失败：${this.intelligentError}`);
      return;
    }
    if(!this.legacyRootWrap || this.legacyRootWrap.parentNode !== this.legacyBody) {
      this.legacyRootWrap = el('div', {class: 'a2ui-root intelligent-ui-root'});
      this.legacyBody.replaceChildren(this.legacyRootWrap);
    }
    if(!this.intelligentMountEl) {
      this.intelligentMountEl = el('div', {class: 'iui-mount', dataset: {role: 'intelligent-mount'}});
      this.legacyRootWrap.replaceChildren(this.intelligentMountEl);
    }
    if(!this.intelligentLoaded && !this.intelligentLoading) {
      this.intelligentMountEl.replaceChildren(el('div', {class: 'iui-loading', dataset: {role: 'iui-loading'}}, '正在加载交互组件…'));
      this.intelligentLoading = true;
      import('./intelligent/solidSurface').then((mod) => {
        this.intelligentLoading = false;
        if(this.disposed || !this.intelligent || this.deleted || !this.components.has('root')) return;
        if(!this.intelligentMountEl) return;
        this.intelligentMountEl.replaceChildren();
        try {
          this.intelligentDispose = mod.mountIntelligentSurface(this, this.intelligentMountEl);
          this.intelligentLoaded = true;
          this.rootEl?.setAttribute('data-intelligent-loaded', 'true');
        } catch(error) {
          this.intelligentError = String(error);
          this.syncIntelligent();
        }
      }).catch((error) => {
        this.intelligentLoading = false;
        this.intelligentError = String(error?.message ?? error);
        this.syncIntelligent();
      });
    }
  }

  private disposeIntelligentLayer(): void {
    if(this.intelligentDispose) {
      try { this.intelligentDispose(); } catch {}
      this.intelligentDispose = undefined;
    }
    this.intelligentLoaded = false;
    this.intelligentMountEl = null;
    this.rootEl?.removeAttribute('data-intelligent-loaded');
  }

  dispose(): void {
    if(this.disposed) return;
    this.persist();
    this.disposeIntelligentLayer();
    this.listeners.clear();
    this.disposed = true;
    this.container.replaceChildren();
  }

}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    const clipboard = (globalThis as any).navigator?.clipboard;
    if(clipboard && typeof clipboard.writeText === 'function') {
      await clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    if(typeof document !== 'undefined' && document.body) {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = typeof (document as any).execCommand === 'function' ?
        !!(document as any).execCommand('copy') : false;
      area.remove();
      return ok;
    }
  } catch {}
  return false;
}

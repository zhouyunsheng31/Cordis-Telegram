/*
 * UISlotRegistry — kernel registry for P2a UI extension points.
 *
 * Features:
 *  - typed slot definitions (first / list / tokens, optional keyed selector)
 *  - contributions sorted by priority desc, order asc, registration seq
 *  - declarative-only enforcement for external plugins; native render
 *    callbacks require trusted/internal visibility and raise
 *    PluginVisibilityError (VISIBILITY_UI_DENIED) otherwise
 *  - failure isolation: a throwing match/render/schema reports an error and
 *    falls through to the next contribution (or back to the host fallback)
 *  - reversible registration: every register returns an idempotent disposer
 *  - change notifications for Solid/browser hot-swap
 */

import {PluginVisibilityError} from '../visibility';
import type {PluginConfig, ServiceVisibility} from '../types';
import {matchesUISlotWhen, renderDeclarativeNode} from './declarative';
import {
  BUILTIN_UI_SLOT_DEFINITIONS,
  type PluginContributes,
  type UISlotContribution,
  type UISlotDefinition,
  type UISlotKind
} from './types';

export type UISlotResolution = {
  contribution: UISlotContribution;
  output: any;
};

export type UISlotKeyedResolution = {
  byKey: Record<string, UISlotResolution>;
  order: string[];
};

export type UISlotErrorInfo = {
  slot: string;
  contributionId?: string;
  pluginId?: string;
  error: unknown;
  phase: 'match' | 'render' | 'validate';
};

export type UISlotActionPayload = {
  slot: string;
  contributionId: string;
  pluginId?: string;
  action: string;
  payload?: any;
};

export type UISlotRegisterOptions = {
  pluginId?: string;
  visibility?: ServiceVisibility;
  declarative?: boolean;
  pluginConfig?: PluginConfig;
};

type Entry = {
  contribution: UISlotContribution;
  pluginId?: string;
  visibility: ServiceVisibility;
  declarative: boolean;
  seq: number;
};

type Evaluation =
  | {kind: 'ok'; output: any}
  | {kind: 'decline'}
  | {kind: 'error'; error: unknown};

const DEFAULT_SLOT_VISIBILITY: ServiceVisibility = 'external';

function isPlainObject(value: any): value is Record<string, any> {
  if(!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export class UISlotRegistry {
  private definitions = new Map<string, UISlotDefinition>();
  private entries = new Map<string, Entry>(); // `${slot}\0${id}`
  private listeners = new Set<() => void>();
  private seq = 0;
  private errorHandler?: (info: UISlotErrorInfo) => void;
  private actionDispatcher?: (payload: UISlotActionPayload) => void;

  constructor(options: {
    definitions?: readonly UISlotDefinition[];
    onError?: (info: UISlotErrorInfo) => void;
    actionDispatcher?: (payload: UISlotActionPayload) => void;
  } = {}) {
    this.errorHandler = options.onError;
    this.actionDispatcher = options.actionDispatcher;
    for(const definition of [...BUILTIN_UI_SLOT_DEFINITIONS, ...(options.definitions ?? [])]) {
      this.defineSlot(definition);
    }
  }

  setErrorHandler(handler: ((info: UISlotErrorInfo) => void) | undefined): void {
    this.errorHandler = handler;
  }

  setActionDispatcher(dispatcher: ((payload: UISlotActionPayload) => void) | undefined): void {
    this.actionDispatcher = dispatcher;
  }

  /* ---------------------------------------------------------------------- */
  /* Slot definitions                                                        */
  /* ---------------------------------------------------------------------- */

  defineSlot(definition: UISlotDefinition): void {
    if(!definition || typeof definition.name !== 'string' || !definition.name) {
      throw new Error('uiSlots.defineSlot: slot name is required');
    }
    if(definition.kind !== 'first' && definition.kind !== 'list' && definition.kind !== 'tokens') {
      throw new Error(`uiSlots.defineSlot: invalid kind for slot "${definition.name}"`);
    }
    if(this.definitions.has(definition.name)) {
      throw new Error(`uiSlots.defineSlot: duplicate slot "${definition.name}"`);
    }
    this.definitions.set(definition.name, {
      ...definition,
      visibility: definition.visibility ?? DEFAULT_SLOT_VISIBILITY,
      keyed: !!definition.keyed
    });
    this.changed();
  }

  hasSlot(name: string): boolean {
    return this.definitions.has(name);
  }

  getSlot(name: string): UISlotDefinition | undefined {
    return this.definitions.get(name);
  }

  listSlots(): UISlotDefinition[] {
    return [...this.definitions.values()].map((definition) => ({...definition}));
  }

  listSlotInfo(): Array<UISlotDefinition & {contributionCount: number; contributions: Array<Record<string, any>>}> {
    return this.listSlots().map((definition) => {
      const contributions = this.listContributions(definition.name);
      return {...definition, contributionCount: contributions.length, contributions};
    });
  }

  /* ---------------------------------------------------------------------- */
  /* Registration                                                            */
  /* ---------------------------------------------------------------------- */

  private validatePluginVisibility(slotDefinition: UISlotDefinition, visibility: ServiceVisibility, pluginId?: string): void {
    // rank comparison identical to services: slot visibility external allows all tiers.
    const rank: Record<ServiceVisibility, number> = {internal: 0, trusted: 1, external: 2};
    const required = slotDefinition.visibility ?? DEFAULT_SLOT_VISIBILITY;
    if(rank[required] < rank[visibility]) {
      const message = `Plugin "${pluginId ?? '(anonymous)'}" (visibility: ${visibility}) cannot contribute to UI slot ` +
        `"${slotDefinition.name}" (visibility: ${required}); requires ${required} visibility`;
      throw new PluginVisibilityError(message, {
        code: 'VISIBILITY_UI_DENIED',
        pluginId,
        service: slotDefinition.name,
        pluginVisibility: visibility,
        serviceVisibility: required,
        requiredVisibility: required,
        details: {slot: slotDefinition.name}
      });
    }
  }

  private raiseNativeDenied(slot: string, pluginId?: string): never {
    const message = `Plugin "${pluginId ?? '(anonymous)'}" (visibility: external) cannot register a native render callback ` +
      `for UI slot "${slot}"; external UI plugins may only contribute declarative schema/data`;
    throw new PluginVisibilityError(message, {
      code: 'VISIBILITY_UI_DENIED',
      pluginId,
      service: slot,
      pluginVisibility: 'external',
      serviceVisibility: 'external',
      requiredVisibility: 'trusted',
      details: {slot, reason: 'native-render-requires-trusted'}
    });
  }

  registerContribution(
    contribution: UISlotContribution,
    options: UISlotRegisterOptions = {}
  ): () => void {
    const slot = contribution?.slot;
    const definition = typeof slot === 'string' ? this.definitions.get(slot) : undefined;
    if(!definition) {
      const error = new Error(`uiSlots.register: unknown slot "${String(slot)}"`);
      this.reportError({slot: String(slot), contributionId: contribution?.id, pluginId: options.pluginId, error, phase: 'validate'});
      throw error;
    }
    if(typeof contribution.id !== 'string' || !contribution.id) {
      throw new Error(`uiSlots.register: contribution id is required for slot "${slot}"`);
    }
    const key = `${slot}\u0000${contribution.id}`;
    if(this.entries.has(key)) {
      throw new Error(`uiSlots.register: duplicate contribution "${contribution.id}" in slot "${slot}"`);
    }
    if(definition.keyed && (typeof contribution.key !== 'string' || !contribution.key)) {
      const error = new Error(`uiSlots.register: slot "${slot}" is keyed; contribution "${contribution.id}" needs a string key`);
      this.reportError({slot, contributionId: contribution.id, pluginId: options.pluginId, error, phase: 'validate'});
      throw error;
    }

    const visibility = options.visibility ?? 'internal';
    const pluginId = options.pluginId ?? contribution.pluginId;
    const hasNativeRender = typeof (contribution as any).render === 'function' || typeof (contribution as any).tokens === 'function';
    const declarative = options.declarative ?? !hasNativeRender;
    if(hasNativeRender && visibility === 'external') {
      this.raiseNativeDenied(slot, pluginId);
    }
    this.validatePluginVisibility(definition, visibility, pluginId);

    if(!declarative && !hasNativeRender) {
      const error = new Error(`uiSlots.register: contribution "${contribution.id}" in slot "${slot}" needs a render function or schema`);
      this.reportError({slot, contributionId: contribution.id, pluginId, error, phase: 'validate'});
      throw error;
    }
    if(declarative && contribution.schema === undefined) {
      const error = new Error(`uiSlots.register: declarative contribution "${contribution.id}" in slot "${slot}" needs a schema (use null to claim and render nothing)`);
      this.reportError({slot, contributionId: contribution.id, pluginId, error, phase: 'validate'});
      throw error;
    }

    const entry: Entry = {
      contribution: {
        ...contribution,
        pluginId,
        priority: typeof contribution.priority === 'number' ? contribution.priority : 0,
        order: typeof contribution.order === 'number' ? contribution.order : 0
      },
      pluginId,
      visibility,
      declarative,
      seq: ++this.seq
    };
    this.entries.set(key, entry);
    this.changed();

    let disposed = false;
    return () => {
      if(disposed) return;
      disposed = true;
      if(this.entries.get(key) === entry) {
        this.entries.delete(key);
        this.changed();
      }
    };
  }

  unregisterContribution(slot: string, id: string): boolean {
    const key = `${slot}\u0000${id}`;
    const removed = this.entries.delete(key);
    if(removed) this.changed();
    return removed;
  }

  /* ---------------------------------------------------------------------- */
  /* Introspection                                                           */
  /* ---------------------------------------------------------------------- */

  private sortedEntries(slot: string): Entry[] {
    const result: Entry[] = [];
    const prefix = `${slot}\u0000`;
    for(const [key, entry] of this.entries) {
      if(key.startsWith(prefix)) result.push(entry);
    }
    return result.sort((left, right) => {
      const priority = (right.contribution.priority ?? 0) - (left.contribution.priority ?? 0);
      if(priority) return priority;
      const order = (left.contribution.order ?? 0) - (right.contribution.order ?? 0);
      if(order) return order;
      return left.seq - right.seq;
    });
  }

  listContributions(slot?: string): Array<Record<string, any>> {
    const slots = slot ? [slot] : [...this.definitions.keys()];
    const result: Array<Record<string, any>> = [];
    for(const slotName of slots) {
      if(!this.definitions.has(slotName)) continue;
      for(const entry of this.sortedEntries(slotName)) {
        result.push({
          slot: slotName,
          id: entry.contribution.id,
          key: entry.contribution.key,
          pluginId: entry.pluginId,
          title: entry.contribution.title,
          priority: entry.contribution.priority ?? 0,
          order: entry.contribution.order ?? 0,
          declarative: entry.declarative,
          visibility: entry.visibility
        });
      }
    }
    return result;
  }

  listRawContributions(slot?: string): UISlotContribution[] {
    const slots = slot ? [slot] : [...this.definitions.keys()];
    const result: UISlotContribution[] = [];
    for(const slotName of slots) {
      if(!this.definitions.has(slotName)) continue;
      for(const entry of this.sortedEntries(slotName)) result.push(entry.contribution);
    }
    return result;
  }

  listKeys(slot: string): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for(const entry of this.sortedEntries(slot)) {
      const key = entry.contribution.key;
      if(typeof key === 'string' && key && !seen.has(key)) {
        seen.add(key);
        result.push(key);
      }
    }
    return result;
  }

  /* ---------------------------------------------------------------------- */
  /* Resolution                                                              */
  /* ---------------------------------------------------------------------- */

  private reportError(info: UISlotErrorInfo): void {
    if(this.errorHandler) {
      try {
        this.errorHandler(info);
        return;
      } catch {}
    }
    console.error(
      `[tweb-plugins] UI slot "${info.slot}" contribution "${info.contributionId ?? '(unknown)'}" failed during ${info.phase}`,
      info.error
    );
  }

  private matches(entry: Entry, ctx: any): boolean {
    const {contribution} = entry;
    const definition = this.definitions.get(contribution.slot);
    if(!definition) return false;

    if(definition.keyed) {
      if(typeof ctx?.key !== 'string' || !ctx.key) return false;
      if(contribution.key !== ctx.key) return false;
    } else if(ctx?.key !== undefined && contribution.key !== undefined && contribution.key !== ctx.key) {
      return false;
    }

    if(!matchesUISlotWhen(contribution.when, ctx)) return false;

    if(typeof (contribution as any).match === 'function') {
      try {
        const matched = (contribution as any).match(ctx);
        if(!matched) return false;
      } catch(error) {
        this.reportError({
          slot: contribution.slot,
          contributionId: contribution.id,
          pluginId: entry.pluginId,
          error,
          phase: 'match'
        });
        return false;
      }
    }
    return true;
  }

  private evaluate(entry: Entry, ctx: any): Evaluation {
    const {contribution} = entry;
    if(contribution.pluginConfig && contribution.pluginConfig.show === false) {
      return {kind: 'ok', output: null};
    }

    if(entry.declarative) {
      try {
        if(!('schema' in contribution) || contribution.schema === undefined) {
          throw new Error(`Declarative contribution "${contribution.id}" in slot "${contribution.slot}" has no schema`);
        }
        if(contribution.schema === null) return {kind: 'ok', output: null};
        const output = renderDeclarativeNode(
          contribution.schema,
          ctx,
          contribution,
          (action, payload) => this.dispatchAction(contribution, action, payload)
        );
        if(output === undefined) return {kind: 'decline'};
        return {kind: 'ok', output};
      } catch(error) {
        this.reportError({
          slot: contribution.slot,
          contributionId: contribution.id,
          pluginId: entry.pluginId,
          error,
          phase: 'render'
        });
        return {kind: 'error', error};
      }
    }

    try {
      const result = (contribution as any).render?.(ctx);
      if(result && typeof result.then === 'function') {
        throw new Error(`Async render output is not supported for UI slot "${contribution.slot}" (${contribution.id})`);
      }
      if(result === undefined) return {kind: 'decline'};
      return {kind: 'ok', output: result};
    } catch(error) {
      this.reportError({
        slot: contribution.slot,
        contributionId: contribution.id,
        pluginId: entry.pluginId,
        error,
        phase: 'render'
      });
      return {kind: 'error', error};
    }
  }

  private dispatchAction(contribution: UISlotContribution, action: string, payload?: any): void {
    const info: UISlotActionPayload = {
      slot: contribution.slot,
      contributionId: contribution.id,
      pluginId: contribution.pluginId,
      action,
      payload
    };
    if(this.actionDispatcher) {
      this.actionDispatcher(info);
      return;
    }
    console.info('[tweb-plugins] UI slot action (no dispatcher)', info);
  }

  resolveFirst<Ctx = any>(slot: string, ctx: Ctx = {} as Ctx): UISlotResolution | undefined {
    for(const entry of this.sortedEntries(slot)) {
      if(!this.matches(entry, ctx)) continue;
      const evaluation = this.evaluate(entry, ctx);
      if(evaluation.kind === 'ok') {
        return {contribution: entry.contribution, output: evaluation.output};
      }
    }
    return undefined;
  }

  resolveAll<Ctx = any>(slot: string, ctx: Ctx = {} as Ctx): UISlotResolution[] {
    const result: UISlotResolution[] = [];
    for(const entry of this.sortedEntries(slot)) {
      if(!this.matches(entry, ctx)) continue;
      const evaluation = this.evaluate(entry, ctx);
      if(evaluation.kind === 'ok' && evaluation.output !== null && evaluation.output !== undefined) {
        result.push({contribution: entry.contribution, output: evaluation.output});
      }
    }
    return result;
  }

  resolveKeyed<Ctx = any>(slot: string, ctx: Ctx = {} as Ctx): UISlotKeyedResolution {
    const byKey: Record<string, UISlotResolution> = {};
    const order: string[] = [];
    for(const entry of this.sortedEntries(slot)) {
      const key = entry.contribution.key;
      if(typeof key !== 'string' || !key) continue;
      if(Object.prototype.hasOwnProperty.call(byKey, key)) continue;
      const keyedContext = {...(ctx as any), key};
      if(!this.matches(entry, keyedContext)) continue;
      const evaluation = this.evaluate(entry, keyedContext);
      if(evaluation.kind === 'ok') {
        byKey[key] = {contribution: entry.contribution, output: evaluation.output};
        order.push(key);
      }
    }
    return {byKey, order};
  }

  resolveTokens<Ctx = any>(slot: string, ctx: Ctx = {} as Ctx): Record<string, string> {
    const result: Record<string, string> = {};
    const seen = new Set<string>();
    for(const entry of this.sortedEntries(slot)) {
      if(!this.matches(entry, ctx)) continue;
      const evaluation = this.evaluate(entry, ctx);
      if(evaluation.kind !== 'ok' || !isPlainObject(evaluation.output)) continue;
      for(const [key, value] of Object.entries(evaluation.output)) {
        if(!key || seen.has(key)) continue;
        if(value === null || value === undefined) continue;
        if(typeof value !== 'string' && typeof value !== 'number') continue;
        seen.add(key);
        result[key] = String(value);
      }
    }
    return result;
  }

  /* ---------------------------------------------------------------------- */
  /* Subscriptions                                                           */
  /* ---------------------------------------------------------------------- */

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private changed(): void {
    for(const listener of [...this.listeners]) {
      try {
        listener();
      } catch(error) {
        console.error('[tweb-plugins] UI slot registry listener failed', error);
      }
    }
  }
}

/** Scoped, visibility-aware contribution API handed to plugins (external safe). */
export type PluginUIContributor = {
  readonly pluginId: string;
  readonly visibility: ServiceVisibility;
  register(contribution: UISlotContribution, options?: {declarative?: boolean}): () => void;
  registerDeclarative(contribution: any): () => void;
  list(slot?: string): Array<Record<string, any>>;
};

export type {PluginContributes, UISlotKind};

declare module 'cordis' {
  interface Context {
    uiSlots: UISlotRegistry;
    uiContributions: PluginUIContributor;
  }
}

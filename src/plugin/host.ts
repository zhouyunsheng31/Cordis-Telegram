/*
 * TwebPluginHost — a Cordis 4 plugin host for tweb.
 *
 * Responsibilities:
 *  - register built-in / third-party plugin manifests + Cordis components
 *  - resolve the layered config plan (manifest defaults -> build defaults ->
 *    profile -> bundles -> remote -> local patch -> session overlay -> URL ->
 *    safe mode, then security policy) into a ResolvedPluginPlan
 *  - enforce service/plugin visibility tiers and event-domain boundaries
 *  - runtime enable / disable / reload (unload is fiber.dispose, so every
 *    ctx.effect, ctx.on, ctx.provide registration is reversed)
 *  - expose the `messageRenderers` registry and `pluginManager` service
 *  - console debug API (`window.__twebPlugins`) and a small log ring buffer
 */

import {Context, type Fiber} from 'cordis';
import './events';
import {MessageRendererRegistry} from './services/messageRenderers';
import {notifyPluginHostChanged} from './runtime';
import {
  DEFAULT_PLUGIN_CONFIG,
  normalizeConfigInput,
  resolvePluginConfig,
  writePluginConfigPatch
} from './config';
import {
  deepCloneConfig,
  PLUGIN_API_VERSION,
  planToConfigRows,
  resolvePluginPlan,
  type PluginPlanDescriptor,
  type ResolvedPluginPlan
} from './plan';
import {
  checkServiceAccess,
  checkVisibilityRequirement,
  effectivePluginVisibility,
  getServiceVisibility as classifyServiceVisibility,
  isServiceVisibility,
  listServiceVisibilities,
  PluginVisibilityError,
  type ServiceVisibilityOverrides
} from './visibility';
import {UISlotRegistry, type PluginUIContributor} from './ui/slots';
import type {UISlotContribution} from './ui/types';
import {
  checkEventAccess,
  listEventDomains,
  type EventAccessAction,
  type EventVisibilityOverrides
} from './domains';
import {satisfiesVersionRange} from './semver';
import type {
  BuiltinPlugin,
  MessageRenderActions,
  MessageRenderer,
  PluginConfig,
  PluginConfigEntry,
  PluginHostOptions,
  PluginInfo,
  PluginLogEntry,
  PluginManifest,
  PluginStateName,
  ServiceVisibility
} from './types';
import type {PluginHostLike} from './hostLike';
import {ExternalPluginRuntime} from './runtime/external';

const CORE_SERVICE_PROPERTIES = new Set<string>([
  'get', 'set', 'provide', 'runtime', 'effect', 'inject', 'use', 'plugin',
  'on', 'once', 'emit', 'emitAsync', 'bail', 'bailAsync', 'cascade',
  'parallel', 'serial', 'waterfall', 'std'
]);

const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]*$/i;

type PluginRecord = {
  manifest: PluginManifest;
  component: any;
  defaultConfig: PluginConfig;
  config: PluginConfig;
  grantedVisibility: ServiceVisibility;
  fiber?: Fiber;
  enabled: boolean;
  error?: string;
  missing?: string[];
  loadCount: number;
  loadedAt?: number;
  lastState?: number;
  notifiedActive?: boolean;
  manifestContributionsActive?: boolean;
  uiContributionDisposers: Set<() => void>;
};

function stateNameFromCode(code: number | undefined): PluginStateName {
  switch(code) {
    case 0: return 'pending';
    case 1: return 'loading';
    case 2: return 'active';
    case 3: return 'failed';
    case 4: return 'disposed';
    case 5: return 'unloading';
    case 6: return 'updating';
    default: return 'disabled';
  }
}

function errorMessage(error: unknown): string {
  if(error instanceof Error) return error.message;
  try {
    return String(error);
  } catch {
    return 'unknown error';
  }
}

function createUIContributorPlaceholder(): PluginUIContributor {
  const fail = () => {
    throw new Error('uiContributions is only available inside a plugin context or via host.getPluginApi(pluginId)');
  };
  return {
    pluginId: '(root)',
    visibility: 'external',
    register: fail,
    registerDeclarative: fail,
    list: () => []
  };
}

function normalizeGrant(input: any): ServiceVisibility | undefined {
  if(input === undefined || input === null) return undefined;
  if(typeof input === 'string') return isServiceVisibility(input) ? input : undefined;
  if(typeof input === 'object') {
    const value = input.visibility ?? input.grantedVisibility;
    return isServiceVisibility(value) ? value : undefined;
  }
  return undefined;
}

export class TwebPluginHost implements PluginHostLike {
  readonly id = 'tweb-plugin-host';
  readonly root: Context;
  readonly registry: MessageRendererRegistry;
  private options: PluginHostOptions;
  private plugins = new Map<string, PluginRecord>();
  private runtimeOverlay: PluginConfigEntry[] = [];
  private logs: PluginLogEntry[] = [];
  private listeners = new Set<() => void>();
  private booted = false;
  private disposed = false;
  private planDirty = true;
  private cachedPlan: ResolvedPluginPlan | undefined;
  readonly uiSlots: UISlotRegistry;
  readonly externalRuntime: ExternalPluginRuntime;

  constructor(options: PluginHostOptions = {}) {
    this.options = options;
    this.root = new Context();
    this.registry = new MessageRendererRegistry();
    this.uiSlots = new UISlotRegistry();
    this.uiSlots.setErrorHandler((info) => {
      this.log(
        'error',
        `UI slot "${info.slot}" contribution "${info.contributionId ?? '(unknown)'}" failed during ${info.phase}: ${errorMessage(info.error)}`,
        info,
        info.pluginId
      );
    });
    this.externalRuntime = new ExternalPluginRuntime(this, this.options.externalRuntime ?? {});
    this.uiSlots.setActionDispatcher((payload) => {
      this.emit('session/ui-action', payload);
      try {
        this.externalRuntime.handleUISlotAction(payload);
      } catch (error) {
        this.log('warn', 'external UI action forwarding failed', error);
      }
    });

    this.registry.subscribe(() => this.notify());
    this.uiSlots.subscribe(() => this.notify());
    (this.root as any).provide('messageRenderers', this.registry);
    (this.root as any).provide('pluginManager', this);
    (this.root as any).provide('uiSlots', this.uiSlots);
    (this.root as any).provide('uiContributions', createUIContributorPlaceholder());

    // Observe asynchronous state transitions (e.g. a pending plugin whose
    // injected service appears later). Cordis 4 publishes `internal/status`
    // from the root event bus; newer builds also have a components registry.
    const onStatus = (fiber: Fiber, oldState: number) => {
      const record = this.findRecordByFiber(fiber);
      if(!record) return;
      const next = fiber.state;
      if(next === 2 && oldState !== 2) {
        this.markActive(record);
      } else if(next === 0 && oldState !== 0) {
        // A dependency was unloaded: dependent fibers go pending until their
        // injected services come back. Keep the recorded state fresh.
        record.notifiedActive = false;
        this.deactivateUIContributions(record);
        record.missing = this.computeMissing(record);
        this.log('info', `plugin pending: ${record.manifest.id}${record.missing?.length ? ` (missing: ${record.missing.join(', ')})` : ''}`);
        this.notify();
      } else if(next === 3) {
        const snapshot: any = (fiber as any).snapshot;
        record.error = errorMessage(snapshot?.error ?? 'fiber failed');
        this.deactivateUIContributions(record);
        this.log('error', `plugin failed: ${record.manifest.id}: ${record.error}`);
        this.emit('tweb/plugin-error', {id: record.manifest.id, error: snapshot?.error});
        this.emit('session/plugin-error', {id: record.manifest.id, error: snapshot?.error});
        this.notify();
      }
    };
    try {
      (this.root as any).on?.('internal/status', onStatus);
      const components = (this.root as any)[(Context as any).components];
      components?.on?.('status', onStatus);
    } catch {/* observe only; never block host creation */}
  }

  isBooted(): boolean {
    return this.booted;
  }

  getHostVersion(): string {
    return this.options.hostVersion ?? PLUGIN_API_VERSION;
  }

  getExternalRuntime(): ExternalPluginRuntime {
    return this.externalRuntime;
  }

  async unregisterPlugin(id: string): Promise<boolean> {
    const record = this.plugins.get(id);
    if(!record) return false;
    if(record.fiber) {
      try {
        await this.disable(id);
      } catch {}
    }
    this.deactivateUIContributions(record);
    this.plugins.delete(id);
    this.invalidatePlan();
    this.notify();
    return true;
  }

  /* ---------------------------------------------------------------------- */
  /* Registration                                                            */
  /* ---------------------------------------------------------------------- */

  registerPlugin(plugin: BuiltinPlugin, grant?: ServiceVisibility | {visibility?: ServiceVisibility; grantedVisibility?: ServiceVisibility}): void {
    const manifest: PluginManifest = plugin?.manifest;
    if(!manifest || typeof manifest.id !== 'string' || !PLUGIN_ID_RE.test(manifest.id)) {
      throw new Error('registerPlugin: manifest.id must match /^[a-z0-9][a-z0-9._-]*$/i');
    }
    if(this.plugins.has(manifest.id)) {
      throw new Error(`registerPlugin: duplicate plugin id "${manifest.id}"`);
    }
    if(manifest.visibility !== undefined && !isServiceVisibility(manifest.visibility)) {
      throw new Error(`registerPlugin: "${manifest.id}" has invalid manifest.visibility "${String(manifest.visibility)}"`);
    }

    const explicitGrant = normalizeGrant(grant);
    if((grant !== undefined) && explicitGrant === undefined) {
      throw new Error(`registerPlugin: "${manifest.id}" received an invalid visibility grant`);
    }
    const defaultGrant = this.options.defaultPluginVisibility ?? 'internal';
    const grantedVisibility: ServiceVisibility = explicitGrant ?? (isServiceVisibility(defaultGrant) ? defaultGrant : 'internal');

    const raw: any = plugin.component;
    let component: any;
    if(typeof raw === 'function') {
      component = {
        name: manifest.id,
        inject: manifest.inject,
        apply: (ctx: Context, config: PluginConfig) => raw(ctx, config)
      };
    } else if(raw && typeof raw.apply === 'function') {
      component = {
        ...raw,
        name: raw.name || manifest.id,
        inject: raw.inject ?? manifest.inject
      };
    } else {
      throw new Error(`registerPlugin: "${manifest.id}" has an invalid component`);
    }

    const baseComponent = component;
    component = {
      ...baseComponent,
      name: baseComponent.name || manifest.id,
      apply: (ctx: Context, config: PluginConfig) => {
        return baseComponent.apply.call(baseComponent, this.wrapPluginContext(ctx, manifest.id), config);
      }
    };

    const normalizedManifest: PluginManifest = {
      ...manifest,
      name: manifest.name || manifest.id,
      version: manifest.version || '0.0.0',
      description: manifest.description || '',
      order: manifest.order ?? 100,
      tags: manifest.tags ?? [],
      required: !!manifest.required,
      dependencies: manifest.dependencies ? {...manifest.dependencies} : {},
      provides: manifest.provides ? [...manifest.provides] : []
    };

    this.plugins.set(manifest.id, {
      manifest: normalizedManifest,
      component,
      defaultConfig: {...(plugin.defaultConfig ?? {}), ...(manifest.defaultConfig ?? {})},
      config: {...(plugin.defaultConfig ?? {}), ...(manifest.defaultConfig ?? {})},
      grantedVisibility,
      enabled: false,
      loadCount: 0,
      uiContributionDisposers: new Set()
    });
    this.invalidatePlan();
  }

  register(plugin: BuiltinPlugin, grant?: ServiceVisibility | {visibility?: ServiceVisibility; grantedVisibility?: ServiceVisibility}): void {
    this.registerPlugin(plugin, grant);
  }

  hasPlugin(id: string): boolean {
    return this.plugins.has(id);
  }

  /* ---------------------------------------------------------------------- */
  /* Config / plan                                                           */
  /* ---------------------------------------------------------------------- */

  private invalidatePlan(): void {
    this.planDirty = true;
    this.cachedPlan = undefined;
  }

  private planDescriptors(): PluginPlanDescriptor[] {
    const result: PluginPlanDescriptor[] = [];
    for(const record of this.plugins.values()) {
      result.push({
        manifest: record.manifest,
        defaultConfig: record.defaultConfig,
        grantedVisibility: record.grantedVisibility,
        inject: this.injectList(record)
      });
    }
    return result;
  }

  private resolvePlanNow(): ResolvedPluginPlan {
    const options = this.options;
    const overlayRows = [
      ...normalizeConfigInput(options.sessionOverlay),
      ...normalizeConfigInput(options.config),
      ...this.runtimeOverlay
    ];
    const defaultGrant = isServiceVisibility(options.defaultPluginVisibility) ? options.defaultPluginVisibility : 'internal';
    const search = options.search !== undefined ? options.search : (typeof location !== 'undefined' ? location.search : '');
    return resolvePluginPlan({
      plugins: this.planDescriptors(),
      buildDefaults: options.buildDefaults !== undefined ? options.buildDefaults : DEFAULT_PLUGIN_CONFIG,
      profile: options.profile,
      bundles: options.bundles,
      remoteConfig: options.remoteConfig,
      localPatch: options.localPatch,
      sessionOverlay: overlayRows.length ? overlayRows : undefined,
      storage: options.storage,
      includeWindow: options.includeWindow,
      includeStorage: options.includeStorage,
      search,
      safeMode: options.safeMode,
      serviceVisibility: options.serviceVisibility,
      defaultGrantVisibility: defaultGrant,
      hostVersion: options.hostVersion ?? PLUGIN_API_VERSION
    });
  }

  getPlan(): ResolvedPluginPlan {
    if(!this.cachedPlan || this.planDirty) {
      this.cachedPlan = this.resolvePlanNow();
      this.planDirty = false;
    }
    return this.cachedPlan;
  }

  getDiagnostics() {
    return this.getPlan().diagnostics;
  }

  getConfig(): PluginConfigEntry[] {
    return planToConfigRows(this.getPlan());
  }

  private resolveConfigFor(record: PluginRecord, plan?: ResolvedPluginPlan): PluginConfig {
    const resolved = plan ?? this.getPlan();
    const config = deepCloneConfig(resolved.config[record.manifest.id] ?? record.defaultConfig ?? {});
    const needsRootScope = record.manifest.id === 'app-bridge' ||
      record.manifest.tags?.includes('app-service') ||
      record.manifest.tags?.includes('root-scope');
    if(needsRootScope && this.options.getRootScope && typeof config.getRootScope !== 'function') {
      config.getRootScope = this.options.getRootScope;
    }
    return config;
  }

  /** Services an injected plugin still waits for (best effort, for pending state). */
  private computeMissing(record: PluginRecord): string[] | undefined {
    const snapshot: any = (record.fiber as any)?.snapshot;
    if(Array.isArray(snapshot?.missing)) return snapshot.missing;
    if(!record.fiber) return undefined;
    const missing = this.injectList(record).filter((name) => !this.getService(name));
    return missing.length ? missing : undefined;
  }

  async setPluginConfig(id: string, patch: PluginConfig): Promise<boolean> {
    const record = this.plugins.get(id);
    if(!record) return false;
    const existing = this.runtimeOverlay.find((row) => row.id === id);
    if(existing) {
      existing.config = {...(existing.config ?? {}), ...(patch ?? {})};
    } else {
      this.runtimeOverlay.push({id, config: {...(patch ?? {})}});
    }
    this.invalidatePlan();
    record.config = this.resolveConfigFor(record);
    if(record.enabled) return this.reload(id);
    this.notify();
    return true;
  }

  /**
   * P3b: re-resolve the layered plan (profile/bundles/remote/patch/storage/
   * URL/safe-mode) and synchronize the running plugin records with it.
   */
  async refreshPlan(): Promise<ResolvedPluginPlan> {
    this.invalidatePlan();
    const plan = this.getPlan();
    if(!this.booted || this.disposed) return plan;
    if(!plan.kernelEnabled) {
      for(const record of [...this.plugins.values()].reverse()) {
        if(record.enabled) await this.disable(record.manifest.id);
      }
      this.notify();
      return plan;
    }
    const desired = new Set(plan.enabled);
    for(const record of [...this.plugins.values()].reverse()) {
      if(record.enabled && !desired.has(record.manifest.id)) {
        await this.disable(record.manifest.id);
      }
    }
    for(const id of plan.order) {
      const record = this.plugins.get(id);
      if(!record) continue;
      if(record.enabled && record.fiber) continue;
      await this.enable(id);
    }
    this.notify();
    return this.getPlan();
  }

  /**
   * P3b: enable/disable a plugin and persist the choice into the local config
   * patch layer (`localStorage['tweb.plugins.config']` by default), so reloads
   * and future boots keep it while higher layers (URL/safe-mode/session
   * overlay) still win through the normal plan resolution.
   */
  async setPluginEnabled(id: string, enabled: boolean, options: {persist?: boolean; storage?: Storage} = {}): Promise<boolean> {
    const record = this.plugins.get(id);
    if(!record) return false;
    if(options.persist === false) {
      return enabled ? this.enable(id) : this.disable(id);
    }
    const storage = options.storage ?? this.options.storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    const written = writePluginConfigPatch([{id, enabled, disabled: !enabled, config: {}}], storage);
    if(!written) throw new Error('plugin config patch storage is unavailable');
    await this.refreshPlan();
    return true;
  }

  /* ---------------------------------------------------------------------- */
  /* Visibility checks                                                       */
  /* ---------------------------------------------------------------------- */

  private recordVisibility(record: PluginRecord): {
    declared: ServiceVisibility;
    granted: ServiceVisibility;
    effective: ServiceVisibility;
  } {
    const declared = isServiceVisibility(record.manifest.visibility) ? record.manifest.visibility : 'trusted';
    const granted = isServiceVisibility(record.grantedVisibility) ? record.grantedVisibility : 'internal';
    return {declared, granted, effective: effectivePluginVisibility(declared, granted)};
  }

  private validateRecordAccess(record: PluginRecord): Error | undefined {
    const {declared, granted, effective} = this.recordVisibility(record);
    const requirementError = checkVisibilityRequirement(record.manifest.id, declared, granted);
    if(requirementError) return requirementError;
    const identity = {id: record.manifest.id, visibility: effective};
    const overrides = this.options.serviceVisibility;
    for(const token of this.injectList(record)) {
      const result = checkServiceAccess(identity, token, overrides, 'access');
      if(!result.allowed) return result.error;
    }
    for(const token of record.manifest.provides ?? []) {
      const result = checkServiceAccess(identity, token, overrides, 'provide');
      if(!result.allowed) return result.error;
    }
    if(record.manifest.apiVersion) {
      const hostVersion = this.options.hostVersion ?? PLUGIN_API_VERSION;
      if(!satisfiesVersionRange(hostVersion, record.manifest.apiVersion)) {
        return new Error(`Plugin "${record.manifest.id}" requires host API ${record.manifest.apiVersion}, host provides ${hostVersion}`);
      }
    }
    for(const [depId, range] of Object.entries(record.manifest.dependencies ?? {})) {
      const dependency = this.plugins.get(depId);
      if(!dependency) {
        return new Error(`Plugin "${record.manifest.id}" depends on missing plugin "${depId}" (${range})`);
      }
      const version = dependency.manifest.version ?? '0.0.0';
      if(!satisfiesVersionRange(version, range)) {
        return new Error(`Plugin "${record.manifest.id}" requires "${depId}" ${range}, but found ${version}`);
      }
    }
    return undefined;
  }

  checkServiceAccessFor(pluginId: string, serviceToken: string, action: 'access' | 'provide' = 'access') {
    const record = this.plugins.get(pluginId);
    if(!record) throw new Error(`Unknown plugin "${pluginId}"`);
    const {effective} = this.recordVisibility(record);
    return checkServiceAccess({id: pluginId, visibility: effective}, serviceToken, this.options.serviceVisibility, action);
  }

  /** Guarded service lookup: rejects with PluginVisibilityError when denied. */
  getServiceFor<T = any>(pluginId: string, name: string): T | undefined {
    const result = this.checkServiceAccessFor(pluginId, name);
    if(!result.allowed) throw result.error;
    return this.getService<T>(name);
  }

  canAccessEvent(pluginId: string, event: string, action: EventAccessAction = 'on') {
    const record = this.plugins.get(pluginId);
    if(!record) throw new Error(`Unknown plugin "${pluginId}"`);
    const {effective} = this.recordVisibility(record);
    return checkEventAccess(
      {id: pluginId, visibility: effective},
      event,
      action,
      this.options.eventVisibility as EventVisibilityOverrides | undefined
    );
  }

  /** Guarded subscription: external plugins cannot listen to live/cap events. */
  onFor(pluginId: string, event: string, listener: (...args: any[]) => any): () => void {
    const result = this.canAccessEvent(pluginId, event, 'on');
    if(!result.allowed) throw result.error;
    return (this.root as any).on(event, listener);
  }

  /** Guarded emit: external plugins cannot emit live/cap events. */
  emitFor(pluginId: string, event: string, ...args: any[]): void {
    const result = this.canAccessEvent(pluginId, event, 'emit');
    if(!result.allowed) throw result.error;
    (this.root as any).emit(event, ...args);
  }

  /** Narrow guarded API handed to a plugin / future external broker. */
  getPluginApi(pluginId: string): any {
    const record = this.plugins.get(pluginId);
    if(!record) throw new Error(`Unknown plugin "${pluginId}"`);
    const {declared, granted, effective} = this.recordVisibility(record);
    return {
      id: pluginId,
      visibility: effective,
      declaredVisibility: declared,
      grantedVisibility: granted,
      getService: <T = any>(name: string) => this.getServiceFor<T>(pluginId, name),
      checkService: (name: string) => this.checkServiceAccessFor(pluginId, name),
      on: (name: string, listener: (...args: any[]) => any) => this.onFor(pluginId, name, listener),
      emit: (name: string, ...args: any[]) => this.emitFor(pluginId, name, ...args),
      checkEvent: (name: string, action: EventAccessAction = 'on') => this.canAccessEvent(pluginId, name, action),
      getConfig: () => deepCloneConfig(this.getPlan().config[pluginId] ?? this.resolveConfigFor(record)),
      ui: this.createUIContributor(pluginId)
    };
  }

  /* ---------------------------------------------------------------------- */
  /* UI slots (P2a)                                                          */
  /* ---------------------------------------------------------------------- */

  getUISlots(): UISlotRegistry {
    return this.uiSlots;
  }

  /** Visibility-aware UI contribution API scoped to one plugin. */
  createUIContributor(pluginId: string): PluginUIContributor {
    const record = this.plugins.get(pluginId);
    if(!record) throw new Error(`Unknown plugin "${pluginId}"`);
    const host = this;
    return {
      pluginId,
      get visibility() {
        return host.recordVisibility(record).effective;
      },
      register: (contribution: UISlotContribution, options?: {declarative?: boolean}) => {
        return host.registerUIContributionFor(pluginId, contribution, options?.declarative);
      },
      registerDeclarative: (contribution: any) => {
        return host.registerUIContributionFor(pluginId, contribution, true);
      },
      list: (slot?: string) => host.uiSlots.listContributions(slot).filter((item) => item.pluginId === pluginId)
    };
  }

  private registerUIContributionFor(pluginId: string, contribution: UISlotContribution, forceDeclarative?: boolean): () => void {
    const record = this.plugins.get(pluginId);
    if(!record) throw new Error(`Unknown plugin "${pluginId}"`);
    const {effective} = this.recordVisibility(record);
    const hasNative = typeof (contribution as any)?.render === 'function' || typeof (contribution as any)?.tokens === 'function';
    if(effective === 'external' && hasNative) {
      const slot = String(contribution?.slot ?? '');
      const message = `Plugin "${pluginId}" (visibility: external) cannot register a native render callback ` +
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
    const normalized: UISlotContribution = {
      ...contribution,
      pluginId,
      pluginConfig: contribution?.pluginConfig ?? deepCloneConfig(record.config)
    };
    const declarative = forceDeclarative ?? !hasNative;
    const dispose = this.uiSlots.registerContribution(normalized, {
      pluginId,
      visibility: effective,
      declarative
    });
    let disposed = false;
    const tracked = () => {
      if(disposed) return;
      disposed = true;
      record.uiContributionDisposers.delete(tracked);
      dispose();
    };
    record.uiContributionDisposers.add(tracked);
    return tracked;
  }

  private deactivateUIContributions(record: PluginRecord): void {
    for(const dispose of [...record.uiContributionDisposers]) {
      try {
        dispose();
      } catch {}
    }
    record.uiContributionDisposers.clear();
    record.manifestContributionsActive = false;
  }

  private activateManifestContributions(record: PluginRecord): void {
    if(record.manifestContributionsActive) return;
    record.manifestContributionsActive = true;
    const declarations = record.manifest.contributes?.ui;
    if(!Array.isArray(declarations) || !declarations.length) return;
    const {effective} = this.recordVisibility(record);
    for(const declaration of declarations) {
      try {
        if(!declaration || typeof declaration !== 'object') {
          throw new Error('manifest UI contribution must be an object');
        }
        if('render' in (declaration as any) || typeof (declaration as any).render === 'function') {
          throw new Error('manifest UI contributions must be declarative schema; render callbacks are not allowed');
        }
        if(!('schema' in (declaration as any)) || (declaration as any).schema === undefined) {
          throw new Error('manifest UI contribution needs a schema (null hides the slot)');
        }
        const contribution: UISlotContribution = {
          ...(declaration as any),
          pluginId: record.manifest.id,
          pluginConfig: deepCloneConfig(record.config)
        };
        const dispose = this.uiSlots.registerContribution(contribution, {
          pluginId: record.manifest.id,
          visibility: effective,
          declarative: true
        });
        record.uiContributionDisposers.add(dispose);
      } catch(error) {
        this.log(
          'error',
          `plugin "${record.manifest.id}" has an invalid UI contribution: ${errorMessage(error)}`,
          undefined,
          record.manifest.id
        );
      }
    }
  }

  /**
   * Plugin-scoped context proxy: `ctx.get('uiContributions')` returns the
   * visibility-aware contributor for this plugin id (and nested `ctx.inject`
   * callbacks get the same treatment). Everything else forwards to the real
   * Cordis context.
   */
  private wrapPluginContext(ctx: any, pluginId: string): any {
    if(!ctx) return ctx;
    const host = this;
    const wrap = (target: any): any => new Proxy(target, {
      get(obj, prop) {
        if(prop === 'get') {
          return (name: string) => {
            if(name === 'uiContributions') return host.createUIContributor(pluginId);
            return obj.get(name);
          };
        }
        if(prop === 'inject') {
          return (deps: any, callback: any) => obj.inject(deps, (subCtx: any) => callback(wrap(subCtx)));
        }
        if(prop === 'twebPluginId') return pluginId;
        const value = Reflect.get(obj, prop, obj);
        return typeof value === 'function' ? value.bind(obj) : value;
      },
      set(obj, prop, value) {
        return Reflect.set(obj, prop, value);
      },
      has(obj, prop) {
        return prop in obj;
      }
    });
    return wrap(ctx);
  }

  /* ---------------------------------------------------------------------- */
  /* Lifecycle                                                               */
  /* ---------------------------------------------------------------------- */

  async boot(): Promise<void> {
    if(this.booted) return;
    this.booted = true;
    const plan = this.getPlan();
    const profile = plan.profile ? ` profile=${plan.profile}` : '';
    this.log('info', `boot: ${this.plugins.size} registered plugin(s), ${plan.enabled.length} enabled, ${Object.keys(plan.disabled).length} disabled${profile}`);

    for(const diagnostic of plan.diagnostics) {
      if(diagnostic.severity === 'error') {
        this.log('error', `plan: ${diagnostic.message}`, diagnostic.details, diagnostic.pluginId);
      } else if(diagnostic.severity === 'warning') {
        this.log('warn', `plan: ${diagnostic.message}`, diagnostic.details, diagnostic.pluginId);
      }
    }
    if(!plan.kernelEnabled) {
      this.log('warn', `plugin kernel disabled by plan (${plan.fallback ?? 'safe fallback'}); no plugins loaded`);
      return;
    }

    for(const id of plan.order) {
      const record = this.plugins.get(id);
      if(!record) continue;
      record.config = this.resolveConfigFor(record, plan);
      await this.enable(id);
    }

    // P2b: optional local external packages are installed after the built-in
    // plan is up; each still obeys the same plan/config lifecycle and starts
    // with explicit permissions only (default deny).
    if(Array.isArray(this.options.externalPlugins)) {
      for(const entry of this.options.externalPlugins) {
        try {
          await this.externalRuntime.installPackage(entry.package, {
            grantedPermissions: entry.grantedPermissions ?? [],
            origin: entry.origin
          });
        } catch(error) {
          this.log('error', `external plugin install failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }

    // P4b: restore persisted external packages/KV (IndexedDB/localStorage)
    // and initialize an optionally configured static signed index. Failures
    // are logged and never block the built-in client from booting.
    try {
      const restored = await this.externalRuntime.restorePersisted();
      if(restored.restored.length || restored.skipped.length) {
        this.log('info', `external plugin restore: ${restored.restored.length} restored, ${restored.skipped.length} skipped`);
      }
    } catch(error) {
      this.log('error', `external plugin restore failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      await this.externalRuntime.initializeStaticIndex();
    } catch(error) {
      this.log('error', `external static index initialization failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private markActive(record: PluginRecord): void {
    if(record.notifiedActive) return;
    record.notifiedActive = true;
    record.loadedAt = Date.now();
    record.loadCount++;
    record.missing = undefined;
    record.error = undefined;
    this.activateManifestContributions(record);
    this.log('info', `plugin loaded: ${record.manifest.id}`);
    const info = this.infoFor(record);
    this.emit('tweb/plugin-loaded', info);
    this.emit('session/plugin-loaded', info);
    this.notify();
  }

  async enable(id: string): Promise<boolean> {
    const record = this.plugins.get(id);
    if(!record) {
      this.log('warn', `enable: unknown plugin "${id}"`);
      return false;
    }
    if(this.disposed) return false;
    if(record.fiber && record.enabled) return true;

    const accessError = this.validateRecordAccess(record);
    if(accessError) {
      record.error = errorMessage(accessError);
      record.enabled = false;
      record.missing = undefined;
      record.loadCount++;
      this.log('error', `plugin "${id}" rejected: ${record.error}`, undefined, id);
      this.emit('tweb/plugin-error', {id, error: accessError});
      this.emit('session/plugin-error', {id, error: accessError});
      this.notify();
      return false;
    }

    const config = this.resolveConfigFor(record);
    record.config = config;
    record.error = undefined;
    record.missing = undefined;
    record.notifiedActive = false;
    record.enabled = true;

    let fiber: Fiber;
    try {
      fiber = this.root.use(record.component, config);
      record.fiber = fiber;
      await fiber;
    } catch(error) {
      record.error = errorMessage(error);
      record.enabled = false;
      record.loadCount++;
      this.log('error', `plugin "${id}" failed to load: ${record.error}`);
      this.emit('tweb/plugin-error', {id, error});
      this.emit('session/plugin-error', {id, error});
      if(record.fiber) {
        try {
          await record.fiber.dispose();
        } catch {}
        record.fiber = undefined;
      }
      this.notify();
      return false;
    }

    const snapshot: any = (fiber as any).snapshot;
    if(fiber.state === 3) {
      const error = snapshot?.error ?? new Error('plugin failed');
      record.error = errorMessage(error);
      record.enabled = false;
      record.loadCount++;
      this.log('error', `plugin "${id}" failed to load: ${record.error}`);
      this.emit('tweb/plugin-error', {id, error});
      this.emit('session/plugin-error', {id, error});
      try {
        await fiber.dispose();
      } catch {}
      record.fiber = undefined;
      this.notify();
      return false;
    }

    if(fiber.state === 0) {
      record.missing = Array.isArray(snapshot?.missing) && snapshot.missing.length ?
        snapshot.missing :
        (this.injectList(record).filter((name) => !this.getService(name)));
      if(!record.missing.length) record.missing = [];
      this.log('warn', `plugin "${id}" is pending; missing services: ${record.missing.join(', ') || '(unknown)'}`);
      this.notify();
      return true;
    }

    this.markActive(record);
    return true;
  }

  async disable(id: string): Promise<boolean> {
    const record = this.plugins.get(id);
    if(!record) {
      this.log('warn', `disable: unknown plugin "${id}"`);
      return false;
    }
    const fiber = record.fiber;
    record.fiber = undefined;
    record.enabled = false;
    record.missing = undefined;
    record.loadedAt = undefined;
    record.notifiedActive = false;

    if(fiber) {
      try {
        await fiber.dispose();
      } catch(error) {
        this.log('warn', `plugin "${id}" dispose failed: ${errorMessage(error)}`);
      }
    }
    this.deactivateUIContributions(record);

    this.log('info', `plugin unloaded: ${id}`);
    this.emit('tweb/plugin-unloaded', id);
    this.emit('session/plugin-unloaded', id);
    this.notify();
    return true;
  }

  async reload(id: string): Promise<boolean> {
    const record = this.plugins.get(id);
    if(!record) return false;
    const wasEnabled = record.enabled;
    if(record.fiber) await this.disable(id);
    if(!wasEnabled) {
      this.notify();
      return false;
    }
    return this.enable(id);
  }

  async toggle(id: string): Promise<boolean> {
    const record = this.plugins.get(id);
    if(!record) return false;
    return record.enabled ? this.disable(id) : this.enable(id);
  }

  async dispose(): Promise<void> {
    if(this.disposed) return;
    this.disposed = true;
    for(const record of [...this.plugins.values()].reverse()) {
      if(record.fiber) {
        try {
          await record.fiber.dispose();
        } catch {}
        record.fiber = undefined;
      }
      this.deactivateUIContributions(record);
      record.enabled = false;
    }
    try {
      await (this.root as any).fiber?.dispose?.();
    } catch {}
    try {
      await this.externalRuntime.dispose();
    } catch {}
    this.log('info', 'plugin host disposed');
    this.notify();
  }

  /* ---------------------------------------------------------------------- */
  /* Introspection                                                           */
  /* ---------------------------------------------------------------------- */

  private findRecordByFiber(fiber: Fiber): PluginRecord | undefined {
    for(const record of this.plugins.values()) {
      if(record.fiber === fiber) return record;
    }
    return undefined;
  }

  private infoFor(record: PluginRecord): PluginInfo {
    const fiber = record.fiber;
    const snapshot: any = (fiber as any)?.snapshot;
    let state: PluginStateName;
    let stateCode: number;
    let error = record.error;
    let missing = record.missing;

    if(record.enabled && fiber) {
      stateCode = fiber.state;
      state = stateNameFromCode(fiber.state);
      if(fiber.state === 0) {
        missing = (Array.isArray(snapshot?.missing) && snapshot.missing.length) ?
          snapshot.missing :
          this.computeMissing(record);
      }
      if(fiber.state === 3 && snapshot?.error) error = errorMessage(snapshot.error);
    } else if(record.error) {
      state = 'failed';
      stateCode = 3;
    } else {
      state = 'disabled';
      stateCode = -1;
    }

    const planEntry = this.plugins.has(record.manifest.id) ? this.getPlan().plugins[record.manifest.id] : undefined;
    const {declared, granted, effective} = this.recordVisibility(record);
    let disabledReason: string | undefined;
    if(!record.enabled) {
      disabledReason = record.error ? undefined : (planEntry?.disabledReason ?? undefined);
    }

    return {
      id: record.manifest.id,
      name: record.manifest.name,
      version: record.manifest.version ?? '0.0.0',
      description: record.manifest.description ?? '',
      enabled: record.enabled,
      state,
      stateCode,
      error,
      missing,
      inject: this.injectList(record),
      order: record.manifest.order ?? 100,
      tags: record.manifest.tags ?? [],
      required: !!record.manifest.required,
      visibility: effective,
      declaredVisibility: declared,
      grantedVisibility: granted,
      disabledReason,
      loadCount: record.loadCount,
      loadedAt: record.loadedAt,
      config: {...record.config}
    };
  }

  private injectList(record: PluginRecord): string[] {
    const raw = record.component?.inject ?? record.manifest.inject;
    if(!raw) return [];
    if(Array.isArray(raw)) return raw.map(String);
    if(typeof raw === 'object') return Object.keys(raw);
    return [];
  }

  list(): PluginInfo[] {
    return [...this.plugins.values()]
      .sort((left, right) => {
        const order = (left.manifest.order ?? 100) - (right.manifest.order ?? 100);
        return order || left.manifest.id.localeCompare(right.manifest.id);
      })
      .map((record) => this.infoFor(record));
  }

  getPluginInfo(id: string): PluginInfo | undefined {
    const record = this.plugins.get(id);
    return record ? this.infoFor(record) : undefined;
  }

  getService<T = any>(name: string, requesterId?: string): T | undefined {
    if(requesterId !== undefined) {
      return this.getServiceFor<T>(requesterId, name);
    }
    try {
      return (this.root as any).get(name) as T;
    } catch {
      return undefined;
    }
  }

  getServiceVisibility(name: string): ServiceVisibility {
    return classifyServiceVisibility(name, this.options.serviceVisibility as ServiceVisibilityOverrides | undefined);
  }

  listServiceVisibilities(): Record<string, ServiceVisibility> {
    return listServiceVisibilities(this.options.serviceVisibility as ServiceVisibilityOverrides | undefined);
  }

  listServices(): string[] {
    try {
      const root: any = this.root;
      const registry = root.reflect ?? root[(Context as any).services] ?? root.registry;
      const props = registry?.props ?? {};
      return Object.keys(props).filter((name) => {
        if(CORE_SERVICE_PROPERTIES.has(name) || name.startsWith('internal')) return false;
        try {
          return root.get(name) !== undefined;
        } catch {
          return false;
        }
      });
    } catch {
      return [];
    }
  }

  getMessageRenderers(): MessageRendererRegistry {
    return this.registry;
  }

  listRenderers(): MessageRenderer[] {
    return this.registry.list();
  }

  /* ---------------------------------------------------------------------- */
  /* Events / logging / subscribers                                          */
  /* ---------------------------------------------------------------------- */

  emit(name: string, ...args: any[]): void {
    try {
      (this.root as any).emit(name, ...args);
    } catch(error) {
      this.log('error', `event "${name}" listener failed: ${errorMessage(error)}`);
    }
  }

  log(level: PluginLogEntry['level'], message: string, data?: any, pluginId?: string): void {
    const entry: PluginLogEntry = {at: Date.now(), level, message, pluginId, data};
    this.logs.push(entry);
    if(this.logs.length > 300) this.logs.splice(0, this.logs.length - 300);
    if(this.options.silent) return;
    const prefix = `[tweb-plugins]${pluginId ? `[${pluginId}]` : ''} ${message}`;
    if(level === 'error') console.error(prefix, data ?? '');
    else if(level === 'warn') console.warn(prefix, data ?? '');
    else if(level === 'debug') console.debug(prefix, data ?? '');
    else console.info(prefix, data ?? '');
  }

  getLogs(): PluginLogEntry[] {
    return this.logs.map((entry) => ({...entry}));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    notifyPluginHostChanged();
    for(const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        console.error('[tweb-plugins] host listener failed', error);
      }
    }
  }

  createMessageActions(input: {message?: any}): MessageRenderActions {
    return {
      sendText: async (text: string, meta?: Record<string, any>): Promise<boolean> => {
        const peerId = meta?.peerId ?? input.message?.peerId;
        let payload: any = {text, peerId, message: input.message, meta};
        // `live/before-send` waterfall: trusted plugins may rewrite or veto.
        try {
          const transformed = (this.root as any).waterfall('live/before-send', payload, () => payload);
          if(transformed === null) return false;
          if(transformed && typeof transformed === 'object') {
            payload = {...payload, ...transformed};
          }
        } catch(error) {
          this.log('warn', 'live/before-send listener failed', error);
        }
        const finalText = typeof payload.text === 'string' ? payload.text : text;
        const finalPeerId = payload.peerId ?? peerId;
        const finalPayload = {...payload, text: finalText, peerId: finalPeerId};
        this.emit('tweb/message-action', finalPayload);
        this.emit('live/message-action', finalPayload);
        if(finalPeerId !== undefined && finalPeerId !== null) {
          const messages = this.getService<any>('app.messages');
          if(messages && typeof messages.sendText === 'function') {
            try {
              await messages.sendText({peerId: finalPeerId, text: finalText});
              return true;
            } catch(error) {
              this.log('warn', 'actions.sendText failed', error);
            }
          }
        }
        return false;
      },
      emit: (event: string, payload?: any) => {
        this.emit(event, payload);
      }
    };
  }

  /* ---------------------------------------------------------------------- */
  /* Debug API (`window.__twebPlugins`)                                      */
  /* ---------------------------------------------------------------------- */

  createDebugApi(): any {
    const api: any = {
      host: this,
      version: '0.2.0',
      list: () => this.list(),
      plugins: () => this.list(),
      inspect: (id?: string) => (id ? this.getPluginInfo(id) : this.list()),
      enable: (id: string) => this.enable(id),
      disable: (id: string) => this.disable(id),
      toggle: (id: string) => this.toggle(id),
      reload: (id: string) => this.reload(id),
      config: () => this.getConfig(),
      setConfig: (id: string, config: PluginConfig) => this.setPluginConfig(id, config),
      plan: () => this.getPlan(),
      diagnostics: () => this.getDiagnostics(),
      visibility: (name: string) => this.getServiceVisibility(name),
      serviceVisibilities: () => this.listServiceVisibilities(),
      eventDomains: () => listEventDomains(),
      canAccessService: (pluginId: string, name: string) => this.checkServiceAccessFor(pluginId, name),
      canAccessEvent: (pluginId: string, name: string, action?: EventAccessAction) => this.canAccessEvent(pluginId, name, action),
      pluginApi: (pluginId: string) => this.getPluginApi(pluginId),
      renderers: () => this.listRenderers().map((renderer) => ({
        id: renderer.id,
        title: renderer.title,
        pluginId: renderer.pluginId,
        priority: renderer.priority
      })),
      rendererIds: () => this.listRenderers().map((renderer) => renderer.id),
      slots: () => this.uiSlots.listSlotInfo(),
      slot: (name?: string) => (name ? this.uiSlots.listContributions(name) : this.uiSlots.listSlotInfo()),
      contributions: (slot?: string) => this.uiSlots.listContributions(slot),
      uiContributor: (pluginId: string) => this.createUIContributor(pluginId),
      external: this.externalRuntime.createDebugApi(),
      services: (name?: string) => (name ? this.getService(name) : this.listServices()),
      listServices: () => this.listServices(),
      logs: (limit?: number) => this.getLogs().slice(-(limit ?? 100)),
      emit: (name: string, ...args: any[]) => this.emit(name, ...args),
      dispose: () => this.dispose()
    };

    api.help = () => {
      if(this.options.silent) return;
      console.info(
        '[tweb-plugins] window.__twebPlugins API:\n' +
        '  .list() / .inspect(id)      list plugins and states\n' +
        '  .enable(id) .disable(id)    mount / unmount a plugin at runtime\n' +
        '  .toggle(id) .reload(id)     toggle / restart a plugin\n' +
        '  .renderers()                message renderers in priority order\n' +
        '  .slots(name?)               UI slot definitions / contributions\n' +
        '  .contributions(slot?)       UI slot contributions in priority order\n' +
        '  .services(name?)            list services or read one\n' +
        '  .config() .setConfig(id, c) view / patch plugin config\n' +
        '  .plan() .diagnostics()      resolved plan, sources and diagnostics\n' +
        '  .visibility(tok) .eventDomains() service/event visibility policy\n' +
        '  .canAccessService(id, tok)  visibility check for a plugin\n' +
        '  .external.install/add/list   external plugin runtime (QuickJS sandbox)\n' +
        '  .openPluginCenter()          open the Plugin Center panel (settings row too)\n' +
        '  .logs(n?)                   recent kernel log lines\n' +
        '  .emit(name, ...args)        dispatch a Cordis event'
      );
    };

    return api;
  }
}

export function createPluginConfigForTests(overrides?: PluginConfigEntry[]): PluginConfigEntry[] {
  return overrides ? normalizeConfigInput(overrides) : normalizeConfigInput(DEFAULT_PLUGIN_CONFIG);
}

export {resolvePluginConfig};

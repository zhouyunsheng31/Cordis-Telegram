/*
 * Host Adapter for one external plugin.
 *
 * Existing Cordis plugin kernel treats the adapter as an `external`-visibility
 * plugin component: it participates in the same manifest/plan/config/enable/
 * reload lifecycle as built-ins, but its component is host-owned code. The
 * adapter:
 *   - owns the Capability Broker and a sandbox engine (QuickJS-in-Worker or
 *     inline QuickJS when Worker is unavailable / in tests),
 *   - registers only the declarative UI contributions / message renderers the
 *     current grant allows, with host-executed match rules and minimal DTOs,
 *   - invokes plugin handlers with a timeout and validates every returned
 *     declarative schema before handing it to the P2a host renderer,
 *   - falls back to the original host UI on any permission, timeout, crash,
 *     oversized message or invalid schema error.
 */

import {ExternalRuntimeError} from '../../sdk/external/errors';
import {clipText, utf8ByteLength} from '../../sdk/external/json';
import {DECLARATIVE_ALLOWED_HOST_COMPONENTS, validateDeclarativeSchema} from '../../sdk/external/schema';
import {
  requiredPermissionForUISlot
} from '../../sdk/external/permissions';
import type {
  ExternalCommandResult,
  ExternalEngineMode,
  ExternalErrorInfo,
  ExternalInstallRecord,
  ExternalPermission,
  ExternalPluginManifest,
  JsonObject
} from '../../sdk/external/types';
import type {MessageRenderContext, BuiltinPlugin, PluginInfo, ServiceVisibility} from '../../types';
import type {PluginUIContributor} from '../../ui/slots';
import type {ResolvedPluginPlan} from '../../plan';
import {CapabilityBroker} from './broker';
import {createExternalEngine, type ExternalEngine, type EngineInvokeResult} from './engine';
import type {ExternalRuntimeLimits} from '../../sdk/external/types';
import {createRendererMatcher, renderExternalSchemaNode} from './schemaRender';

export interface ExternalHostBridge {
  hasPlugin(id: string): boolean;
  registerPlugin(plugin: BuiltinPlugin, grant?: ServiceVisibility | {visibility?: ServiceVisibility; grantedVisibility?: ServiceVisibility}): void;
  unregisterPlugin?(id: string): boolean | Promise<boolean>;
  enable(id: string): Promise<boolean>;
  disable(id: string): Promise<boolean>;
  reload(id: string): Promise<boolean>;
  isBooted(): boolean;
  getPlan(): ResolvedPluginPlan;
  getPluginInfo?(id: string): PluginInfo | undefined;
  getHostVersion?(): string;
  emit(name: string, ...args: any[]): void;
  log(level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: any, pluginId?: string): void;
  getService<T = any>(name: string): T | undefined;
}

export type ExternalAdapterOptions = {
  manifest: ExternalPluginManifest;
  source: string;
  broker: CapabilityBroker;
  host: ExternalHostBridge;
  installRecord: ExternalInstallRecord;
  limits: ExternalRuntimeLimits;
  engineMode: ExternalEngineMode;
  workerFactory?: (url: URL) => Worker;
  /** Called after storage mutations so the host persistence queue can flush. */
  flushPersistence?: () => Promise<void>;
};

function errorInfo(code: string, message: string, details?: Record<string, any>): ExternalErrorInfo {
  return {code, message, ...(details ? {details} : {})};
}

export type AdapterDebugInfo = {
  pluginId: string;
  name: string;
  version: string;
  active: boolean;
  disposed: boolean;
  transport?: string;
  engineStats?: Record<string, any>;
  permissions: {declared: string[]; granted: string[]};
  commands: Array<{id: string; title: string; input: string; granted: boolean}>;
  renderers: Array<{id: string; title?: string; priority: number; rule: any; granted: boolean}>;
  uiContributions: Array<{id: string; slot: string; granted: boolean; requiredPermission: string | null}>;
  kv: Record<string, any>;
  lastError?: ExternalErrorInfo;
  installRecord: ExternalInstallRecord;
};

export class ExternalPluginAdapter {
  readonly pluginId: string;
  readonly manifest: ExternalPluginManifest;
  readonly source: string;
  readonly broker: CapabilityBroker;
  readonly installRecord: ExternalInstallRecord;
  private readonly host: ExternalHostBridge;
  private readonly limits: ExternalRuntimeLimits;
  private readonly engineMode: ExternalEngineMode;
  private readonly workerFactory?: (url: URL) => Worker;
  private readonly flushPersistence?: () => Promise<void>;

  private ctx: any;
  private engine: ExternalEngine | undefined;
  private engineStartPromise: Promise<void> | undefined;
  private engineGeneration = 0;
  private active = false;
  private disposed = false;
  private lastError: ExternalErrorInfo | undefined;
  private invokeQueue: Promise<void> = Promise.resolve();
  private currentConfig: JsonObject = {};

  constructor(options: ExternalAdapterOptions) {
    this.pluginId = options.manifest.id;
    this.manifest = options.manifest;
    this.source = options.source;
    this.broker = options.broker;
    this.host = options.host;
    this.installRecord = options.installRecord;
    this.limits = options.limits;
    this.engineMode = options.engineMode;
    this.workerFactory = options.workerFactory;
    this.flushPersistence = options.flushPersistence;
  }

  get isActive(): boolean {
    return this.active && !this.disposed;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  getEngine(): ExternalEngine | undefined {
    return this.engine;
  }

  private log(level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: any): void {
    try {
      this.host.log(level, message, data, this.pluginId);
    } catch {}
  }

  /* ---------------------------------------------------------------------- */
  /* Cordis adapter component entry (`apply`)                                */
  /* ---------------------------------------------------------------------- */

  async apply(ctx: any, config: any): Promise<void> {
    if(this.disposed) throw new ExternalRuntimeError('E_PLUGIN_DISABLED', 'external plugin was uninstalled');
    this.ctx = ctx;
    this.currentConfig = config && typeof config === 'object' ? {...config} : {};
    this.broker.updateSettings(this.currentConfig);
    this.lastError = undefined;

    try {
      await this.startEngine();
      if(this.disposed) throw new ExternalRuntimeError('E_PLUGIN_DISABLED', 'external plugin was uninstalled');

      ctx.effect(() => () => {
        this.active = false;
        this.destroyEngine('plugin unloaded');
        this.ctx = undefined;
      }, `external:${this.pluginId}:lifecycle`);

      this.registerUIContributions(ctx);
      this.registerMessageRenderers(ctx);
      this.active = true;
    } catch(error) {
      const info = error instanceof ExternalRuntimeError ?
        error.toInfo() :
        {code: 'E_PLUGIN_LOAD', message: error instanceof Error ? error.message : String(error)} as ExternalErrorInfo;
      this.lastError = info;
      this.destroyEngine('apply failed');
      this.active = false;
      this.ctx = undefined;
      this.log('error', `external plugin failed to start: ${info.code}: ${info.message}`);
      throw error;
    }
  }

  private registerUIContributions(ctx: any): void {
    const declarations = this.manifest.contributes?.ui ?? [];
    if(!declarations.length) return;
    let contributor: PluginUIContributor | undefined;
    try {
      contributor = ctx.get('uiContributions');
    } catch {
      contributor = undefined;
    }
    if(!contributor || typeof contributor.registerDeclarative !== 'function') {
      this.log('warn', 'uiContributions service is unavailable; skipping declarative UI contributions');
      return;
    }
    for(const declaration of declarations) {
      const required = requiredPermissionForUISlot(declaration.slot);
      if(required && !this.broker.has(required)) {
        this.log('info', `skipping UI contribution "${declaration.id}" in slot "${declaration.slot}": capability "${required}" is not granted`);
        continue;
      }
      try {
        const allowHost = declaration.slot === 'composer.toolbar.extra';
        validateDeclarativeSchema(declaration.schema, {
          allowHostComponents: allowHost,
          allowedHostComponents: allowHost ? DECLARATIVE_ALLOWED_HOST_COMPONENTS : []
        });
        contributor.registerDeclarative(declaration);
      } catch(error) {
        this.log('error', `invalid declarative UI contribution "${declaration.id}" skipped`, {
          error: error instanceof Error ? error.message : String(error)
        });
      }
    }
  }

  private registerMessageRenderers(ctx: any): void {
    const rules = this.manifest.contributes?.renderers ?? [];
    if(!rules.length) return;
    const granted = this.broker.has('ui.render:message') && this.broker.has('message.read:matched');
    if(!granted) {
      this.log('info', 'skipping message renderers: capabilities "ui.render:message" and/or "message.read:matched" are not granted');
      return;
    }
    let registry: any;
    try {
      registry = ctx.get('messageRenderers');
    } catch {
      registry = undefined;
    }
    if(!registry || typeof registry.register !== 'function') {
      this.log('warn', 'messageRenderers registry is unavailable; skipping external renderers');
      return;
    }
    const disposers: Array<() => void> = [];
    for(const rule of rules) {
      const matcher = createRendererMatcher(rule.match);
      const rendererId = `external:${this.pluginId}:${rule.id}`;
      try {
        const dispose = registry.register({
          id: rendererId,
          title: rule.title ?? this.manifest.name,
          pluginId: this.pluginId,
          priority: rule.priority ?? 50,
          match: (renderContext: MessageRenderContext) => {
            if(!this.isActive) return false;
            if(!this.broker.has('ui.render:message') || !this.broker.has('message.read:matched')) return false;
            return matcher(renderContext.text);
          },
          render: (renderContext: MessageRenderContext) => {
            return this.renderMessage(rule.id, renderContext);
          }
        });
        disposers.push(dispose);
      } catch(error) {
        this.log('error', `failed to register external message renderer "${rule.id}"`, {
          error: error instanceof Error ? error.message : String(error)
        });
      }
    }
    ctx.effect(() => () => {
      for(const dispose of disposers) {
        try {
          dispose();
        } catch {}
      }
      disposers.length = 0;
    }, `external:${this.pluginId}:renderers`);
  }

  /* ---------------------------------------------------------------------- */
  /* Engine lifecycle                                                        */
  /* ---------------------------------------------------------------------- */

  private startEngine(): Promise<void> {
    if(this.disposed) return Promise.reject(new ExternalRuntimeError('E_PLUGIN_DISABLED', 'external plugin was uninstalled'));
    if(this.engine && this.engine.isStarted()) return Promise.resolve();
    if(this.engineStartPromise) return this.engineStartPromise;
    this.destroyEngine('restarting');
    const generation = ++this.engineGeneration;
    this.lastError = undefined;
    const engine = createExternalEngine({
      mode: this.engineMode,
      init: {
        pluginId: this.pluginId,
        pluginVersion: this.manifest.version,
        apiVersion: this.manifest.apiVersion,
        source: this.source,
        limits: {
          memoryLimitBytes: this.limits.memoryLimitBytes,
          maxStackBytes: this.limits.maxStackBytes,
          invocationTimeoutMs: this.limits.invocationTimeoutMs,
          initTimeoutMs: this.limits.initTimeoutMs,
          maxMessageBytes: this.limits.maxMessageBytes,
          workerKillGraceMs: this.limits.workerKillGraceMs
        }
      },
      hostCall: async (method, paramsJson) => {
        const reply = this.broker.handleHostCall(method, paramsJson);
        if((method === 'storage.set' || method === 'storage.delete') && this.flushPersistence) {
          try {
            await this.flushPersistence();
          } catch {}
        }
        return reply;
      },
      workerFactory: this.workerFactory
    });
    this.engine = engine;
    const start = engine.start().then(() => {
      if(generation !== this.engineGeneration || this.disposed) {
        try {
          engine.destroy('stale');
        } catch {}
        throw new ExternalRuntimeError('E_ENGINE_DESTROYED', 'engine was replaced while starting');
      }
    }).catch((error) => {
      const info = error instanceof ExternalRuntimeError ?
        error.toInfo() :
        {code: 'E_PLUGIN_LOAD', message: error instanceof Error ? error.message : String(error)} as ExternalErrorInfo;
      this.lastError = info;
      if(generation === this.engineGeneration) {
        this.destroyEngine('start failed');
      }
      throw error;
    }).finally(() => {
      if(generation === this.engineGeneration) this.engineStartPromise = undefined;
    });
    this.engineStartPromise = start;
    return start;
  }

  destroyEngine(reason = 'stopped'): void {
    this.engineGeneration++;
    const engine = this.engine;
    this.engine = undefined;
    this.engineStartPromise = undefined;
    if(engine) {
      try {
        engine.destroy(reason);
      } catch {}
    }
  }

  cancelInFlight(reason = 'cancelled'): void {
    this.destroyEngine(reason);
  }

  /* ---------------------------------------------------------------------- */
  /* Invocation / permissions                                                */
  /* ---------------------------------------------------------------------- */

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.invokeQueue.then(task, task);
    this.invokeQueue = run.then(() => {}, () => {});
    return run;
  }

  private async invokeNow(
    method: string,
    paramsJson: string,
    required: ExternalPermission[],
    options: {timeoutMs: number; epoch: number}
  ): Promise<EngineInvokeResult> {
    if(!this.isActive) {
      return {ok: false, error: errorInfo('E_PLUGIN_DISABLED', 'external plugin is not active')};
    }
    if(this.broker.getEpoch() !== options.epoch) {
      return {ok: false, error: errorInfo('E_PERMISSION_DENIED', 'permission grant changed before invocation started')};
    }
    const auth = this.broker.authorize(required);
    if(auth) return {ok: false, error: auth};
    if(typeof paramsJson !== 'string') return {ok: false, error: errorInfo('E_INVALID_PARAM', 'invoke params must be JSON text')};
    const bytes = utf8ByteLength(paramsJson);
    if(bytes > this.limits.maxMessageBytes) {
      return {
        ok: false,
        error: errorInfo('E_MESSAGE_TOO_LARGE', `invoke params exceed ${this.limits.maxMessageBytes} bytes`, {
          bytes,
          maxMessageBytes: this.limits.maxMessageBytes
        })
      };
    }

    if(!this.engine || !this.engine.isStarted()) {
      try {
        await this.startEngine();
      } catch(error) {
        const info = error instanceof ExternalRuntimeError ?
          error.toInfo() :
          {code: 'E_ENGINE_CRASHED', message: error instanceof Error ? error.message : String(error)} as ExternalErrorInfo;
        return {ok: false, error: info};
      }
    }
    const engine = this.engine;
    if(!engine) return {ok: false, error: errorInfo('E_ENGINE_DESTROYED', 'engine is not available')};

    let result: EngineInvokeResult;
    try {
      result = await engine.invoke(method, paramsJson, {timeoutMs: options.timeoutMs});
    } catch(error) {
      result = {
        ok: false,
        error: error instanceof ExternalRuntimeError ?
          error.toInfo() :
          {code: 'E_ENGINE_CRASHED', message: error instanceof Error ? error.message : String(error)}
      };
    }

    // A grant/revoke that happened while the engine was working invalidates
    // this result even if the plugin tried to swallow the host-call denial.
    if(this.broker.getEpoch() !== options.epoch) {
      return {ok: false, error: errorInfo('E_PERMISSION_DENIED', 'permission grant changed during invocation')};
    }
    const postAuth = this.broker.authorize(required);
    if(postAuth) return {ok: false, error: postAuth};

    if(!result.ok) {
      const fatal = result.error.code === 'E_TIMEOUT' ||
        result.error.code === 'E_MEMORY_LIMIT' ||
        result.error.code === 'E_ENGINE_CRASHED' ||
        result.error.code === 'E_ENGINE_DESTROYED';
      this.lastError = result.error;
      if(fatal) this.destroyEngine(`invocation failed: ${result.error.code}`);
      else this.log('debug', `invocation ${method} failed: ${result.error.code}: ${result.error.message}`, result.error);
    }
    return result;
  }

  invoke(
    method: string,
    paramsJson: string,
    required: ExternalPermission[],
    options: {timeoutMs?: number} = {}
  ): Promise<EngineInvokeResult> {
    const epoch = this.broker.getEpoch();
    const timeoutMs = Math.max(1, options.timeoutMs ?? this.limits.invocationTimeoutMs);
    return this.enqueue(() => this.invokeNow(method, paramsJson, required, {timeoutMs, epoch}));
  }

  /* ---------------------------------------------------------------------- */
  /* Commands / renderers / action events                                    */
  /* ---------------------------------------------------------------------- */

  async runCommand(
    commandId: string,
    input?: {selectionText?: string},
    options: {timeoutMs?: number} = {}
  ): Promise<ExternalCommandResult> {
    const declaration = (this.manifest.contributes?.commands ?? []).find((command) => command.id === commandId);
    if(!declaration) {
      return {ok: false, error: errorInfo('E_UNKNOWN_COMMAND', `command "${commandId}" is not declared by plugin "${this.pluginId}"`)};
    }
    const required: ExternalPermission[] = ['commands.register', 'ui.render:message'];
    if(declaration.input === 'selection') required.push('message.read:selected');
    let dto: Record<string, any> = {};
    if(declaration.input === 'selection') {
      const clipped = clipText(input?.selectionText, this.limits.maxSelectionChars);
      dto = {selectionText: clipped.text, truncated: clipped.truncated};
    }
    const paramsJson = JSON.stringify({commandId, input: dto});
    const timeoutMs = options.timeoutMs ?? this.limits.commandTimeoutMs;
    const result = await this.invoke('command.invoke', paramsJson, required, {timeoutMs});
    if(!result.ok) return {ok: false, error: result.error};
    const value = result.value;
    if(value === null || value === undefined) {
      return {ok: true, value: null, schema: null, node: null};
    }
    try {
      validateDeclarativeSchema(value, {allowHostComponents: false});
      const node = renderExternalSchemaNode(value, {
        pluginId: this.pluginId,
        slot: 'external.command',
        contributionId: `command:${commandId}`,
        onAction: (action, payload) => {
          this.handleDynamicAction({
            slot: 'external.command',
            contributionId: `command:${commandId}`,
            commandId,
            action,
            payload
          });
        }
      });
      return {ok: true, value, schema: value, node};
    } catch(error) {
      const info = error instanceof ExternalRuntimeError ?
        error.toInfo() :
        errorInfo('E_INVALID_SCHEMA', error instanceof Error ? error.message : String(error));
      this.lastError = info;
      this.log('warn', `command "${commandId}" returned an invalid declarative schema: ${info.message}`);
      return {ok: false, error: info};
    }
  }

  private async renderMessage(rendererId: string, renderContext: MessageRenderContext): Promise<Node | undefined> {
    if(!this.isActive) return undefined;
    const clipped = clipText(renderContext.text, this.limits.maxMessageChars);
    const paramsJson = JSON.stringify({
      rendererId,
      input: {text: clipped.text, truncated: clipped.truncated}
    });
    const result = await this.invoke(
      'renderer.render',
      paramsJson,
      ['ui.render:message', 'message.read:matched'],
      {timeoutMs: this.limits.rendererTimeoutMs}
    );
    if(!result.ok) {
      if(result.error.code !== 'E_PLUGIN_DISABLED') {
        this.log('warn', `message renderer "${rendererId}" failed and fell back to the original component: ${result.error.code}: ${result.error.message}`);
      }
      return undefined;
    }
    const value = result.value;
    if(value === null || value === undefined) return undefined;
    try {
      validateDeclarativeSchema(value, {allowHostComponents: false});
      return renderExternalSchemaNode(value, {
        pluginId: this.pluginId,
        slot: 'external.renderer',
        contributionId: `renderer:${rendererId}`,
        onAction: (action, payload) => {
          this.handleDynamicAction({
            slot: 'external.renderer',
            contributionId: `renderer:${rendererId}`,
            rendererId,
            action,
            payload
          });
        }
      }) ?? undefined;
    } catch(error) {
      const info = error instanceof ExternalRuntimeError ?
        error.toInfo() :
        errorInfo('E_INVALID_SCHEMA', error instanceof Error ? error.message : String(error));
      this.lastError = info;
      this.log('warn', `message renderer "${rendererId}" returned an invalid declarative schema: ${info.message}; falling back`);
      return undefined;
    }
  }

  private handleDynamicAction(info: {
    slot: string;
    contributionId: string;
    commandId?: string;
    rendererId?: string;
    action: string;
    payload?: any;
  }): void {
    const eventPayload = {
      slot: info.slot,
      contributionId: info.contributionId,
      pluginId: this.pluginId,
      action: info.action,
      payload: info.payload,
      ...(info.commandId ? {commandId: info.commandId} : {}),
      ...(info.rendererId ? {rendererId: info.rendererId} : {})
    };
    try {
      this.host.emit('session/ui-action', eventPayload);
    } catch {}
    void this.deliverActionEvent(eventPayload);
  }

  deliverActionEvent(eventPayload: Record<string, any>): void {
    if(!this.isActive) return;
    const auth = this.broker.authorizeEvent('action');
    if(auth) {
      this.log('debug', `action event not delivered: ${auth.message}`);
      return;
    }
    const paramsJson = JSON.stringify({event: 'action', payload: eventPayload});
    void this.invoke('event.dispatch', paramsJson, ['events.subscribe:external'], {timeoutMs: this.limits.eventTimeoutMs}).then((result) => {
      if(!result.ok) {
        this.log('debug', `action event handler failed: ${result.error.code}: ${result.error.message}`);
      }
    });
  }

  /* ---------------------------------------------------------------------- */
  /* Grant / debug                                                           */
  /* ---------------------------------------------------------------------- */

  grant(permissions: ExternalPermission[]): string[] {
    return this.broker.grant(permissions);
  }

  revoke(permissions: ExternalPermission[]): string[] {
    this.cancelInFlight('permission revoked');
    return this.broker.revoke(permissions);
  }

  dispose(): void {
    if(this.disposed) return;
    this.disposed = true;
    this.active = false;
    this.ctx = undefined;
    this.destroyEngine('disposed');
  }

  getInstallRecord(): ExternalInstallRecord {
    return {
      ...this.installRecord,
      grantedPermissions: this.broker.listGranted()
    };
  }

  toDebugInfo(): AdapterDebugInfo {
    const commands = (this.manifest.contributes?.commands ?? []).map((command) => ({
      id: command.id,
      title: command.title,
      input: command.input ?? 'none',
      granted: this.broker.has('commands.register') &&
        (command.input !== 'selection' || this.broker.has('message.read:selected'))
    }));
    const renderers = (this.manifest.contributes?.renderers ?? []).map((renderer) => ({
      id: renderer.id,
      title: renderer.title,
      priority: renderer.priority ?? 50,
      rule: renderer.match,
      granted: this.broker.has('ui.render:message') && this.broker.has('message.read:matched')
    }));
    const uiContributions = (this.manifest.contributes?.ui ?? []).map((contribution) => {
      const required = requiredPermissionForUISlot(contribution.slot);
      return {
        id: contribution.id,
        slot: contribution.slot,
        requiredPermission: required,
        granted: !required || this.broker.has(required)
      };
    });
    return {
      pluginId: this.pluginId,
      name: this.manifest.name,
      version: this.manifest.version,
      active: this.isActive,
      disposed: this.disposed,
      transport: this.engine?.transport,
      engineStats: this.engine?.getStats(),
      permissions: {declared: this.broker.listDeclared(), granted: this.broker.listGranted()},
      commands,
      renderers,
      uiContributions,
      kv: this.broker.getKVStats() as any,
      ...(this.lastError ? {lastError: this.lastError} : {}),
      installRecord: this.getInstallRecord()
    };
  }
}

export function createExternalAdapterPlugin(adapter: ExternalPluginAdapter): BuiltinPlugin {
  const manifest = adapter.manifest;
  const inject: string[] = ['uiContributions'];
  if(manifest.contributes?.renderers?.length) inject.push('messageRenderers');
  const pluginManifest: any = {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description ?? '',
    visibility: 'external',
    order: 900,
    tags: ['external', 'external-runtime'],
    apiVersion: manifest.apiVersion,
    inject,
    defaultConfig: manifest.defaultConfig ?? {}
  };
  return {
    manifest: pluginManifest,
    component: {
      name: manifest.id,
      inject,
      apply: (ctx: any, config: any) => adapter.apply(ctx, config)
    },
    defaultConfig: manifest.defaultConfig ?? {}
  };
}

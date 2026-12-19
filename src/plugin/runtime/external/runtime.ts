/*
 * External Plugin Runtime (P2b / P4a MVP).
 *
 * One assembly system, two execution models: external plugins are registered
 * into the existing Cordis plugin host as `external` visibility adapter plugins
 * (host-owned component), participate in the same plan/config/enable/disable/
 * reload lifecycle, and are executed in QuickJS (Worker when available).
 *
 * Local package install only; no market/backend/index. `verifyPackage` is the
 * hook where a future static signed index plugs in.
 */

import {ExternalRuntimeError} from '../../sdk/external/errors';
import {utf8ByteLength} from '../../sdk/external/json';
import {validateGrantRequest} from '../../sdk/external/permissions';
import type {
  ExternalEngineMode,
  ExternalInstallOptions,
  ExternalInstallVerification,
  ExternalPermission,
  ExternalPluginPackage,
  ExternalRuntimeLimits,
  ExternalRuntimeOptions
} from '../../sdk/external/types';
import type {BuiltinPlugin} from '../../types';
import {PLUGIN_API_VERSION} from '../../plan';
import {CapabilityBroker} from './broker';
import {
  createExternalAdapterPlugin,
  ExternalPluginAdapter,
  type AdapterDebugInfo,
  type ExternalHostBridge
} from './hostAdapter';
import {ExternalKVStore} from './kv';
import {resolveExternalKVQuota, resolveExternalLimits} from './limits';
import {computePackageHash, normalizeExternalPackage} from './localPackage';

export type ExternalInstallResult = {
  adapter: ExternalPluginAdapter;
  record: ReturnType<ExternalPluginAdapter['getInstallRecord']>;
};

export type ExternalRuntimeLog = (level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: any, pluginId?: string) => void;

export class ExternalPluginRuntime {
  private readonly host: ExternalHostBridge;
  private readonly limits: ExternalRuntimeLimits;
  private readonly kvStore: ExternalKVStore;
  private readonly engineMode: ExternalEngineMode;
  private readonly verifyPackage?: ExternalRuntimeOptions['verifyPackage'];
  private readonly workerFactory?: (url: URL) => Worker;
  private readonly adapters = new Map<string, ExternalPluginAdapter>();
  private disposed = false;

  constructor(host: ExternalHostBridge, options: ExternalRuntimeOptions = {}) {
    this.host = host;
    this.limits = resolveExternalLimits(options.limits);
    this.kvStore = new ExternalKVStore(resolveExternalKVQuota(options.kvQuota));
    this.engineMode = options.engineMode ?? 'auto';
    this.verifyPackage = options.verifyPackage;
    this.workerFactory = options.workerFactory;
  }

  getLimits(): ExternalRuntimeLimits {
    return {...this.limits};
  }

  getKVStore(): ExternalKVStore {
    return this.kvStore;
  }

  private hostVersion(): string {
    try {
      return this.host.getHostVersion?.() ?? PLUGIN_API_VERSION;
    } catch {
      return PLUGIN_API_VERSION;
    }
  }

  private log(level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: any, pluginId?: string): void {
    try {
      this.host.log(level, message, data, pluginId);
    } catch {}
  }

  listAdapters(): ExternalPluginAdapter[] {
    return [...this.adapters.values()];
  }

  getAdapter(pluginId: string): ExternalPluginAdapter | undefined {
    return this.adapters.get(pluginId);
  }

  list(): AdapterDebugInfo[] {
    return [...this.adapters.values()].map((adapter) => adapter.toDebugInfo());
  }

  inspect(pluginId: string): AdapterDebugInfo | undefined {
    return this.adapters.get(pluginId)?.toDebugInfo();
  }

  /* ---------------------------------------------------------------------- */
  /* Install / uninstall                                                     */
  /* ---------------------------------------------------------------------- */

  async installPackage(rawPackage: any, options: ExternalInstallOptions = {}): Promise<ExternalPluginAdapter> {
    if(this.disposed) throw new ExternalRuntimeError('E_ENGINE_DESTROYED', 'external plugin runtime is disposed');
    const pkg: ExternalPluginPackage = normalizeExternalPackage(rawPackage, {hostVersion: this.hostVersion()});
    const manifest = pkg.manifest;

    if(this.adapters.has(manifest.id) || this.host.hasPlugin(manifest.id)) {
      throw new ExternalRuntimeError('E_DUPLICATE_PLUGIN', `plugin "${manifest.id}" is already registered`, {pluginId: manifest.id});
    }
    const sourceBytes = utf8ByteLength(pkg.source);
    if(sourceBytes > this.limits.maxSourceBytes) {
      throw new ExternalRuntimeError(
        'E_MESSAGE_TOO_LARGE',
        `plugin source exceeds ${this.limits.maxSourceBytes} bytes`,
        {pluginId: manifest.id, bytes: sourceBytes, maxSourceBytes: this.limits.maxSourceBytes}
      );
    }

    const declared = [...(manifest.permissions ?? []), ...(manifest.optionalPermissions ?? [])];
    const declaredSet = new Set(declared);
    const grantedPermissions = options.grantedPermissions ?? [];
    if(!Array.isArray(grantedPermissions)) {
      throw new ExternalRuntimeError('E_INVALID_PARAM', 'grantedPermissions must be an array of capability strings');
    }
    const grantError = validateGrantRequest(declaredSet, grantedPermissions);
    if(grantError) {
      throw new ExternalRuntimeError(
        grantError.code === 'E_PERMISSION_NOT_DECLARED' ? 'E_PERMISSION_NOT_DECLARED' : (grantError.code ?? 'E_PERMISSION_DENIED'),
        `Cannot grant capability "${grantError.permission}": ${grantError.reason}`,
        {pluginId: manifest.id, permission: grantError.permission, capability: grantError.capability}
      );
    }
    const uniqueGranted = [...new Set(grantedPermissions)];

    const packageHash = await computePackageHash(manifest, pkg.source);
    if(pkg.integrity?.sha256 && packageHash && pkg.integrity.sha256.toLowerCase() !== packageHash.toLowerCase()) {
      throw new ExternalRuntimeError(
        'E_VERIFICATION_FAILED',
        `package integrity mismatch: expected ${pkg.integrity.sha256}, got ${packageHash}`,
        {pluginId: manifest.id, expected: pkg.integrity.sha256, actual: packageHash}
      );
    }

    let verification: ExternalInstallVerification = {
      status: 'unverified',
      verifier: 'local-package',
      reason: 'local packages are not signed in P4a; signature verification is a P4b static-index hook'
    };
    if(this.verifyPackage) {
      let outcome;
      try {
        outcome = await this.verifyPackage(pkg, {packageHash, manifest});
      } catch(error) {
        throw new ExternalRuntimeError(
          'E_VERIFICATION_FAILED',
          `package verification failed: ${error instanceof Error ? error.message : String(error)}`,
          {pluginId: manifest.id}
        );
      }
      if(!outcome || !outcome.ok) {
        throw new ExternalRuntimeError(
          'E_VERIFICATION_FAILED',
          `package verification rejected "${manifest.id}": ${outcome?.reason ?? 'rejected'}`,
          {pluginId: manifest.id}
        );
      }
      verification = {
        status: outcome.status ?? 'verified',
        verifier: outcome.verifier ?? 'host-verifier',
        ...(outcome.reason ? {reason: outcome.reason} : {})
      };
      if(verification.status === 'rejected') {
        throw new ExternalRuntimeError('E_VERIFICATION_FAILED', `package verification rejected "${manifest.id}"`, {pluginId: manifest.id});
      }
    }

    const origin = options.origin ?? pkg.origin ?? {kind: 'local' as const};
    const installRecord = {
      pluginId: manifest.id,
      version: manifest.version,
      installedAt: Date.now(),
      ...(packageHash ? {packageHash} : {}),
      origin,
      verification,
      declaredPermissions: [...(manifest.permissions ?? [])],
      optionalPermissions: [...(manifest.optionalPermissions ?? [])],
      grantedPermissions: uniqueGranted
    };

    const broker = new CapabilityBroker({
      pluginId: manifest.id,
      declaredPermissions: declared,
      grantedPermissions: uniqueGranted,
      kvStore: this.kvStore,
      settings: manifest.defaultConfig ?? {},
      maxMessageBytes: this.limits.maxMessageBytes,
      log: (level, message, data) => this.log(level, message, data, manifest.id)
    });

    const adapter = new ExternalPluginAdapter({
      manifest,
      source: pkg.source,
      broker,
      host: this.host,
      installRecord,
      limits: this.limits,
      engineMode: this.engineMode,
      workerFactory: this.workerFactory
    });
    this.adapters.set(manifest.id, adapter);

    try {
      const plugin: BuiltinPlugin = createExternalAdapterPlugin(adapter);
      this.host.registerPlugin(plugin, 'external');
    } catch(error) {
      this.adapters.delete(manifest.id);
      throw error;
    }

    this.log('info', `external plugin installed: ${manifest.id}@${manifest.version} (granted: ${uniqueGranted.join(', ') || 'none'})`, {
      packageHash,
      verification: verification.status,
      origin: origin.kind
    }, manifest.id);

    if(this.host.isBooted()) {
      let plan;
      try {
        plan = this.host.getPlan();
      } catch {
        plan = undefined;
      }
      const enabledByPlan = !plan || (plan.kernelEnabled && plan.plugins?.[manifest.id]?.enabled !== false);
      if(enabledByPlan) {
        await this.host.enable(manifest.id);
      }
    }

    return adapter;
  }

  async uninstall(pluginId: string): Promise<boolean> {
    const adapter = this.adapters.get(pluginId);
    if(!adapter) return false;
    this.adapters.delete(pluginId);
    try {
      const info = this.host.getPluginInfo?.(pluginId);
      if(info?.enabled) {
        try {
          await this.host.disable(pluginId);
        } catch {}
      }
      if(this.host.unregisterPlugin) {
        try {
          await this.host.unregisterPlugin(pluginId);
        } catch {}
      }
    } finally {
      adapter.dispose();
      this.kvStore.clearPlugin(pluginId);
    }
    this.log('info', `external plugin uninstalled: ${pluginId}`, undefined, pluginId);
    return true;
  }

  /* ---------------------------------------------------------------------- */
  /* Grants (re-checked on every RPC; revoke invalidates in-flight work)     */
  /* ---------------------------------------------------------------------- */

  private async resyncPlugin(pluginId: string, reload: boolean): Promise<void> {
    if(!reload) return;
    let info;
    try {
      info = this.host.getPluginInfo?.(pluginId);
    } catch {}
    if(info?.enabled) {
      try {
        await this.host.reload(pluginId);
      } catch(error) {
        this.log('warn', `external plugin reload after grant change failed: ${error instanceof Error ? error.message : String(error)}`, undefined, pluginId);
      }
    }
  }

  async grant(pluginId: string, permissions: ExternalPermission[]): Promise<string[]> {
    const adapter = this.adapters.get(pluginId);
    if(!adapter) throw new ExternalRuntimeError('E_UNKNOWN_PLUGIN', `unknown external plugin "${pluginId}"`, {pluginId});
    const granted = adapter.grant(permissions);
    await this.resyncPlugin(pluginId, true);
    return granted;
  }

  async revoke(pluginId: string, permissions: ExternalPermission[]): Promise<string[]> {
    const adapter = this.adapters.get(pluginId);
    if(!adapter) throw new ExternalRuntimeError('E_UNKNOWN_PLUGIN', `unknown external plugin "${pluginId}"`, {pluginId});
    const granted = adapter.revoke(permissions);
    await this.resyncPlugin(pluginId, true);
    return granted;
  }

  /* ---------------------------------------------------------------------- */
  /* Invocation helpers                                                      */
  /* ---------------------------------------------------------------------- */

  async runCommand(
    pluginId: string,
    commandId: string,
    input?: {selectionText?: string},
    options: {timeoutMs?: number} = {}
  ) {
    const adapter = this.adapters.get(pluginId);
    if(!adapter) {
      return {
        ok: false,
        error: {code: 'E_UNKNOWN_PLUGIN', message: `unknown external plugin "${pluginId}"`}
      };
    }
    return adapter.runCommand(commandId, input, options);
  }

  listCommands(pluginId?: string): Array<{pluginId: string; id: string; title: string; input: string; granted: boolean}> {
    const result: Array<{pluginId: string; id: string; title: string; input: string; granted: boolean}> = [];
    for(const adapter of this.adapters.values()) {
      if(pluginId && adapter.pluginId !== pluginId) continue;
      for(const command of adapter.toDebugInfo().commands) {
        result.push({pluginId: adapter.pluginId, ...command});
      }
    }
    return result;
  }

  listRenderers(pluginId?: string): Array<{pluginId: string; id: string; title?: string; priority: number; rule: any; granted: boolean}> {
    const result: Array<{pluginId: string; id: string; title?: string; priority: number; rule: any; granted: boolean}> = [];
    for(const adapter of this.adapters.values()) {
      if(pluginId && adapter.pluginId !== pluginId) continue;
      for(const renderer of adapter.toDebugInfo().renderers) {
        result.push({pluginId: adapter.pluginId, ...renderer});
      }
    }
    return result;
  }

  /** Forward a declarative slot action (host already emitted session/ui-action) to its plugin. */
  handleUISlotAction(payload: Record<string, any>): void {
    const pluginId = payload?.pluginId;
    if(typeof pluginId !== 'string') return;
    const adapter = this.adapters.get(pluginId);
    if(!adapter || !adapter.isActive) return;
    if(adapter.broker.authorizeEvent('action')) return;
    const paramsJson = JSON.stringify({event: 'action', payload});
    void adapter.invoke('event.dispatch', paramsJson, ['events.subscribe:external'], {
      timeoutMs: this.limits.eventTimeoutMs
    }).then((result) => {
      if(!result.ok) {
        this.log('debug', `external action event handler failed: ${result.error.code}: ${result.error.message}`, undefined, pluginId);
      }
    });
  }

  getKV(pluginId: string): Record<string, any> | undefined {
    return this.adapters.get(pluginId)?.broker.dumpKV();
  }

  getKVStats(pluginId: string) {
    return this.adapters.get(pluginId)?.broker.getKVStats();
  }

  getPermissions(pluginId: string) {
    const adapter = this.adapters.get(pluginId);
    if(!adapter) return undefined;
    return {
      declared: adapter.broker.listDeclared(),
      granted: adapter.broker.listGranted()
    };
  }

  async dispose(): Promise<void> {
    if(this.disposed) return;
    this.disposed = true;
    for(const adapter of this.adapters.values()) {
      try {
        adapter.dispose();
      } catch {}
    }
    this.adapters.clear();
    this.kvStore.clearAll();
  }

  /* ---------------------------------------------------------------------- */
  /* Debug API (`window.__twebPlugins.external`)                             */
  /* ---------------------------------------------------------------------- */

  createDebugApi(): any {
    return {
      list: () => this.list(),
      inspect: (pluginId: string) => this.inspect(pluginId),
      install: (pkg: any, options: {permissions?: ExternalPermission[]; grantedPermissions?: ExternalPermission[]; origin?: any} = {}) => {
        return this.installPackage(pkg, {
          grantedPermissions: options.grantedPermissions ?? options.permissions ?? [],
          origin: options.origin
        });
      },
      uninstall: (pluginId: string) => this.uninstall(pluginId),
      grant: (pluginId: string, permissions: ExternalPermission[]) => this.grant(pluginId, permissions),
      revoke: (pluginId: string, permissions: ExternalPermission[]) => this.revoke(pluginId, permissions),
      permissions: (pluginId: string) => this.getPermissions(pluginId),
      commands: (pluginId?: string) => this.listCommands(pluginId),
      renderers: (pluginId?: string) => this.listRenderers(pluginId),
      runCommand: (pluginId: string, commandId: string, input?: {selectionText?: string}, options?: {timeoutMs?: number}) => {
        return this.runCommand(pluginId, commandId, input, options);
      },
      kv: (pluginId: string) => this.getKV(pluginId),
      kvStats: (pluginId: string) => this.getKVStats(pluginId),
      limits: () => this.getLimits(),
      kvQuota: () => this.kvStore.getQuota()
    };
  }
}


/*
 * External Plugin Runtime (P2b / P4a MVP + P4b persistence & static index).
 *
 * One assembly system, two execution models: external plugins are registered
 * into the existing Cordis plugin host as `external` visibility adapter plugins
 * (host-owned component), participate in the same plan/config/enable/disable/
 * reload lifecycle, and are executed in QuickJS (Worker when available).
 *
 * P4b adds host-owned persistence (IndexedDB/localStorage) for installed
 * packages + private KV, atomic replace/update with rollback safety, and a
 * static signed index manager (`pluginIndexManager`).
 */

import {ExternalRuntimeError} from '../../sdk/external/errors';
import {utf8ByteLength} from '../../sdk/external/json';
import {validateGrantRequest} from '../../sdk/external/permissions';
import type {
  ExternalEngineMode,
  ExternalInstallOptions,
  ExternalInstallRecord,
  ExternalInstallVerification,
  ExternalPackageOrigin,
  ExternalPermission,
  ExternalPluginManifest,
  ExternalPluginPackage,
  ExternalPluginSignature,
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
import type {ExternalPluginPersistence, PersistedExternalPlugin} from './persistence';
import {StaticPluginIndexManager} from '../../ecosystem/pluginIndexManager';

export type ExternalInstallResult = {
  adapter: ExternalPluginAdapter;
  record: ReturnType<ExternalPluginAdapter['getInstallRecord']>;
};

export type ExternalRuntimeLog = (level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: any, pluginId?: string) => void;

export type ExternalRestoreResult = {
  restored: string[];
  skipped: string[];
};

type InstalledPackageMeta = {
  manifest: ExternalPluginManifest;
  source: string;
  origin?: ExternalPackageOrigin;
  integrity?: {sha256?: string};
  signature?: ExternalPluginSignature;
  installedAt: number;
  packageHash?: string;
  packageSha256?: string;
  verification?: ExternalInstallVerification;
};

type PreparedInstall = {
  pkg: ExternalPluginPackage;
  manifest: ExternalPluginManifest;
  packageHash?: string;
  verification: ExternalInstallVerification;
  uniqueGranted: ExternalPermission[];
  origin: ExternalPackageOrigin;
  packageSha256?: string;
  installedAt: number;
  installRecord: ExternalInstallRecord;
};

export class ExternalPluginRuntime {
  private readonly host: ExternalHostBridge;
  private readonly limits: ExternalRuntimeLimits;
  private readonly kvStore: ExternalKVStore;
  private readonly engineMode: ExternalEngineMode;
  private readonly verifyPackage?: ExternalRuntimeOptions['verifyPackage'];
  private readonly workerFactory?: (url: URL) => Worker;
  private readonly persistence?: ExternalPluginPersistence;
  private readonly adapters = new Map<string, ExternalPluginAdapter>();
  private readonly installedMeta = new Map<string, InstalledPackageMeta>();
  private readonly indexManager: StaticPluginIndexManager;
  private readonly staticIndexOptions: ExternalRuntimeOptions['staticIndex'];
  private persistenceQueue: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(host: ExternalHostBridge, options: ExternalRuntimeOptions = {}) {
    this.host = host;
    this.limits = resolveExternalLimits(options.limits);
    this.kvStore = new ExternalKVStore(resolveExternalKVQuota(options.kvQuota));
    this.engineMode = options.engineMode ?? 'auto';
    this.verifyPackage = options.verifyPackage;
    this.workerFactory = options.workerFactory;
    this.persistence = options.persistence === false ? undefined : options.persistence;
    this.staticIndexOptions = options.staticIndex;
    this.indexManager = new StaticPluginIndexManager(this, options.staticIndex ?? {}, (level, message, data) => this.log(level, message, data));
    if(this.persistence) this.bindKVListener();
  }

  private bindKVListener(): void {
    this.kvStore.setChangeListener((change) => {
      if(!this.persistence || this.disposed) return;
      if(change.type === 'set') {
        void this.queuePersistence(() => this.persistence!.setKVEntry(change.pluginId, change.key, change.value));
      } else if(change.type === 'delete') {
        void this.queuePersistence(() => this.persistence!.deleteKVEntry(change.pluginId, change.key));
      } else if(change.type === 'clear') {
        void this.queuePersistence(() => this.persistence!.clearPluginKV(change.pluginId));
      }
    });
  }

  private queuePersistence(task: () => Promise<void>): Promise<void> {
    const run = this.persistenceQueue.then(task, task);
    this.persistenceQueue = run.then(() => {}, (error) => {
      this.log('warn', `external plugin persistence failed: ${error instanceof Error ? error.message : String(error)}`);
    });
    return run;
  }

  async flushPersistence(): Promise<void> {
    try {
      await this.persistenceQueue;
    } catch {}
  }

  getLimits(): ExternalRuntimeLimits {
    return {...this.limits};
  }

  getKVStore(): ExternalKVStore {
    return this.kvStore;
  }

  getPersistence(): ExternalPluginPersistence | undefined {
    return this.persistence;
  }

  getIndexManager(): StaticPluginIndexManager {
    return this.indexManager;
  }

  getHostVersion(): string {
    return this.hostVersion();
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
  /* Persistent package helpers                                              */
  /* ---------------------------------------------------------------------- */

  exportPackage(pluginId: string): PersistedExternalPlugin | undefined {
    const meta = this.installedMeta.get(pluginId);
    const adapter = this.adapters.get(pluginId);
    if(!meta || !adapter) return undefined;
    const record = adapter.getInstallRecord();
    return {
      schemaVersion: 1,
      pluginId,
      manifest: meta.manifest,
      source: meta.source,
      ...(meta.origin ? {origin: meta.origin} : {}),
      ...(meta.integrity ? {integrity: meta.integrity} : {}),
      ...(meta.signature ? {signature: meta.signature} : {}),
      installedAt: meta.installedAt,
      ...(meta.packageHash ? {packageHash: meta.packageHash} : {}),
      ...(meta.packageSha256 ? {packageSha256: meta.packageSha256} : {}),
      ...(meta.verification ? {verification: meta.verification} : {}),
      declaredPermissions: [...(adapter.manifest.permissions ?? [])],
      optionalPermissions: [...(adapter.manifest.optionalPermissions ?? [])],
      grantedPermissions: adapter.broker.listGranted()
    };
  }

  private async persistPluginRecord(pluginId: string): Promise<void> {
    if(!this.persistence) return;
    const record = this.exportPackage(pluginId);
    if(!record) return;
    try {
      await this.queuePersistence(() => this.persistence!.putPackage(record));
    } catch(error) {
      this.log('warn', `failed to persist external plugin "${pluginId}": ${error instanceof Error ? error.message : String(error)}`, undefined, pluginId);
    }
  }

  /**
   * Restore persisted packages + KV into this runtime (called by host boot).
   * Persisted packages are registered through the same validation/lifecycle as
   * fresh installs; corrupted records are skipped and deleted self-healingly.
   */
  async restorePersisted(): Promise<ExternalRestoreResult> {
    const result: ExternalRestoreResult = {restored: [], skipped: []};
    if(!this.persistence || this.disposed) return result;

    try {
      const entries = await this.persistence.listKVEntries();
      const byPlugin = new Map<string, Record<string, any>>();
      for(const entry of entries) {
        if(!entry || typeof entry.pluginId !== 'string' || typeof entry.key !== 'string') continue;
        let map = byPlugin.get(entry.pluginId);
        if(!map) {
          map = {};
          byPlugin.set(entry.pluginId, map);
        }
        map[entry.key] = entry.value;
      }
      for(const [pluginId, map] of byPlugin) {
        const hydrated = this.kvStore.hydratePlugin(pluginId, map);
        if(hydrated.skipped) {
          this.log('warn', `skipped ${hydrated.skipped} persisted KV entr${hydrated.skipped === 1 ? 'y' : 'ies'} for "${pluginId}" (quota/invalid)`, {loaded: hydrated.loaded, skipped: hydrated.skipped}, pluginId);
        }
      }
    } catch(error) {
      this.log('warn', `failed to load persisted external KV: ${error instanceof Error ? error.message : String(error)}`);
    }

    let records: PersistedExternalPlugin[] = [];
    try {
      records = await this.persistence.listPackages();
    } catch(error) {
      this.log('warn', `failed to list persisted external packages: ${error instanceof Error ? error.message : String(error)}`);
      return result;
    }
    records.sort((left, right) => (left?.installedAt ?? 0) - (right?.installedAt ?? 0));
    for(const record of records) {
      const pluginId = typeof record?.pluginId === 'string' ? record.pluginId : '(invalid)';
      try {
        if(!record || record.schemaVersion !== 1 || typeof record.pluginId !== 'string' || !record.pluginId) {
          throw new ExternalRuntimeError('E_INVALID_PARAM', 'persisted external package record is malformed');
        }
        if(!record.manifest || typeof record.manifest !== 'object' || record.manifest.id !== record.pluginId) {
          throw new ExternalRuntimeError('E_MANIFEST_INVALID', 'persisted package manifest id does not match its record');
        }
        if(typeof record.source !== 'string' || !record.source) {
          throw new ExternalRuntimeError('E_MANIFEST_INVALID', 'persisted package source is missing');
        }
        if(this.adapters.has(record.pluginId) || this.host.hasPlugin(record.pluginId)) {
          this.log('info', `persisted external plugin "${record.pluginId}" already registered; skipping restore`, undefined, record.pluginId);
          result.skipped.push(record.pluginId);
          continue;
        }
        const rawPackage: any = {
          manifest: record.manifest,
          source: record.source,
          ...(record.origin ? {origin: record.origin} : {}),
          ...(record.integrity ? {integrity: record.integrity} : {}),
          ...(record.signature ? {signature: record.signature} : {})
        };
        const prepared = await this.prepareInstall(rawPackage, {
          grantedPermissions: record.grantedPermissions ?? [],
          origin: record.origin,
          verification: record.verification ?? {status: 'unverified', verifier: 'persistence', reason: 'restored from host persistence'},
          ...(record.packageSha256 ? {packageSha256: record.packageSha256} : {}),
          installedAt: typeof record.installedAt === 'number' ? record.installedAt : Date.now()
        });
        await this.registerPrepared(prepared);
        result.restored.push(record.pluginId);
        this.log('info', `restored external plugin: ${record.pluginId}@${record.manifest.version}`, {
          granted: prepared.uniqueGranted.join(', ') || 'none'
        }, record.pluginId);
      } catch(error) {
        result.skipped.push(pluginId);
        this.log('error', `failed to restore persisted external plugin "${pluginId}": ${error instanceof Error ? error.message : String(error)}`, undefined, pluginId);
        try {
          await this.persistence.deletePackage(pluginId);
          await this.persistence.clearPluginKV(pluginId);
        } catch {}
      }
    }
    return result;
  }

  async initializeStaticIndex(): Promise<void> {
    if(!this.staticIndexOptions) return;
    try {
      await this.indexManager.initialize(this.staticIndexOptions);
    } catch(error) {
      this.log('warn', `static index configuration failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Install / update / uninstall                                            */
  /* ---------------------------------------------------------------------- */

  private async prepareInstall(rawPackage: any, options: ExternalInstallOptions = {}): Promise<PreparedInstall> {
    const pkg: ExternalPluginPackage = normalizeExternalPackage(rawPackage, {hostVersion: this.hostVersion()});
    const manifest = pkg.manifest;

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

    let verification: ExternalInstallVerification;
    if(options.verification) {
      verification = {...options.verification};
      if(verification.status === 'rejected') {
        throw new ExternalRuntimeError('E_VERIFICATION_FAILED', `package verification rejected "${manifest.id}"`, {pluginId: manifest.id});
      }
    } else {
      verification = {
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
      }
    }
    if(verification.status === 'rejected') {
      throw new ExternalRuntimeError('E_VERIFICATION_FAILED', `package verification rejected "${manifest.id}"`, {pluginId: manifest.id});
    }

    const origin = options.origin ?? pkg.origin ?? {kind: 'local' as const};
    const installedAt = typeof options.installedAt === 'number' ? options.installedAt : Date.now();
    const installRecord: ExternalInstallRecord = {
      pluginId: manifest.id,
      version: manifest.version,
      installedAt,
      ...(packageHash ? {packageHash} : {}),
      ...(options.packageSha256 ? {packageSha256: options.packageSha256.toLowerCase()} : {}),
      origin,
      verification,
      declaredPermissions: [...(manifest.permissions ?? [])],
      optionalPermissions: [...(manifest.optionalPermissions ?? [])],
      grantedPermissions: uniqueGranted
    };

    return {
      pkg,
      manifest,
      ...(packageHash ? {packageHash} : {}),
      verification,
      uniqueGranted,
      origin,
      ...(options.packageSha256 ? {packageSha256: options.packageSha256.toLowerCase()} : {}),
      installedAt,
      installRecord
    };
  }

  private shouldEnableByPlan(pluginId: string): boolean {
    if(!this.host.isBooted()) return false;
    try {
      const plan = this.host.getPlan();
      return !plan || (plan.kernelEnabled && plan.plugins?.[pluginId]?.enabled !== false);
    } catch {
      return true;
    }
  }

  private async registerPrepared(prepared: PreparedInstall): Promise<ExternalPluginAdapter> {
    const {manifest} = prepared;
    const broker = new CapabilityBroker({
      pluginId: manifest.id,
      declaredPermissions: [...(manifest.permissions ?? []), ...(manifest.optionalPermissions ?? [])],
      grantedPermissions: prepared.uniqueGranted,
      kvStore: this.kvStore,
      settings: manifest.defaultConfig ?? {},
      maxMessageBytes: this.limits.maxMessageBytes,
      log: (level, message, data) => this.log(level, message, data, manifest.id)
    });

    const adapter = new ExternalPluginAdapter({
      manifest,
      source: prepared.pkg.source,
      broker,
      host: this.host,
      installRecord: prepared.installRecord,
      limits: this.limits,
      engineMode: this.engineMode,
      workerFactory: this.workerFactory,
      flushPersistence: () => this.flushPersistence()
    });
    this.adapters.set(manifest.id, adapter);

    try {
      const plugin: BuiltinPlugin = createExternalAdapterPlugin(adapter);
      this.host.registerPlugin(plugin, 'external');
    } catch(error) {
      this.adapters.delete(manifest.id);
      adapter.dispose();
      throw error;
    }

    this.installedMeta.set(manifest.id, {
      manifest,
      source: prepared.pkg.source,
      ...(prepared.pkg.origin ? {origin: prepared.pkg.origin} : {}),
      ...(prepared.pkg.integrity ? {integrity: prepared.pkg.integrity} : {}),
      ...(prepared.pkg.signature ? {signature: prepared.pkg.signature} : {}),
      installedAt: prepared.installedAt,
      ...(prepared.packageHash ? {packageHash: prepared.packageHash} : {}),
      ...(prepared.packageSha256 ? {packageSha256: prepared.packageSha256} : {}),
      verification: prepared.verification
    });
    void prepared.origin;

    if(this.shouldEnableByPlan(manifest.id)) {
      await this.host.enable(manifest.id);
    }
    return adapter;
  }

  private async removeAdapter(pluginId: string, options: {preserveKV?: boolean} = {}): Promise<void> {
    const adapter = this.adapters.get(pluginId);
    if(!adapter) return;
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
      if(!options.preserveKV) this.kvStore.clearPlugin(pluginId);
    }
  }

  async installPackage(rawPackage: any, options: ExternalInstallOptions = {}): Promise<ExternalPluginAdapter> {
    if(this.disposed) throw new ExternalRuntimeError('E_ENGINE_DESTROYED', 'external plugin runtime is disposed');
    const prepared = await this.prepareInstall(rawPackage, options);
    const manifest = prepared.manifest;

    if(this.adapters.has(manifest.id) || this.host.hasPlugin(manifest.id)) {
      throw new ExternalRuntimeError('E_DUPLICATE_PLUGIN', `plugin "${manifest.id}" is already registered`, {pluginId: manifest.id});
    }

    const adapter = await this.registerPrepared(prepared);
    if(this.persistence && !options.skipPersist) await this.persistPluginRecord(manifest.id);
    this.log('info', `external plugin installed: ${manifest.id}@${manifest.version} (granted: ${prepared.uniqueGranted.join(', ') || 'none'})`, {
      packageHash: prepared.packageHash,
      packageSha256: prepared.packageSha256,
      verification: prepared.verification.status,
      origin: prepared.origin.kind
    }, manifest.id);
    return adapter;
  }

  /**
   * Replace an installed external plugin atomically: the new package is fully
   * validated/verified before the old adapter is removed; if registering or
   * activating the new package fails, the previous package is restored. KV is
   * preserved across the swap.
   */
  async replacePackage(rawPackage: any, options: ExternalInstallOptions = {}): Promise<ExternalPluginAdapter> {
    if(this.disposed) throw new ExternalRuntimeError('E_ENGINE_DESTROYED', 'external plugin runtime is disposed');
    const prepared = await this.prepareInstall(rawPackage, options);
    const pluginId = prepared.manifest.id;
    const oldAdapter = this.adapters.get(pluginId);
    if(!oldAdapter) {
      return this.installPackage(rawPackage, options);
    }
    const oldMeta = this.installedMeta.get(pluginId);
    const oldGranted = oldAdapter.broker.listGranted();
    await this.removeAdapter(pluginId, {preserveKV: true});
    this.installedMeta.delete(pluginId);

    let newAdapter: ExternalPluginAdapter | undefined;
    try {
      newAdapter = await this.registerPrepared(prepared);
      if(this.shouldEnableByPlan(pluginId) && !newAdapter.isActive) {
        const lastError = newAdapter.toDebugInfo().lastError;
        throw new ExternalRuntimeError(
          lastError?.code ?? 'E_PLUGIN_LOAD',
          lastError?.message ?? `updated external plugin "${pluginId}" failed to activate`,
          {pluginId}
        );
      }
    } catch(error) {
      try {
        if(newAdapter || this.adapters.has(pluginId)) await this.removeAdapter(pluginId, {preserveKV: true});
      } catch {}
      this.installedMeta.delete(pluginId);
      if(oldMeta) {
        try {
          const oldRaw: any = {
            manifest: oldMeta.manifest,
            source: oldMeta.source,
            ...(oldMeta.origin ? {origin: oldMeta.origin} : {}),
            ...(oldMeta.signature ? {signature: oldMeta.signature} : {})
          };
          const restored = await this.prepareInstall(oldRaw, {
            grantedPermissions: oldGranted,
            origin: oldMeta.origin,
            verification: oldMeta.verification ?? {status: 'unverified', verifier: 'rollback'},
            ...(oldMeta.packageSha256 ? {packageSha256: oldMeta.packageSha256} : {}),
            installedAt: oldMeta.installedAt
          });
          await this.registerPrepared(restored);
          this.log('warn', `restored previous package "${pluginId}"@${oldMeta.manifest.version} after failed update`, undefined, pluginId);
        } catch(restoreError) {
          this.log('error', `failed to restore previous package "${pluginId}" after failed update: ${restoreError instanceof Error ? restoreError.message : String(restoreError)}`, undefined, pluginId);
        }
      }
      throw error;
    }

    if(this.persistence && !options.skipPersist) await this.persistPluginRecord(pluginId);
    this.log('info', `external plugin replaced: ${pluginId}@${prepared.manifest.version} (granted: ${prepared.uniqueGranted.join(', ') || 'none'})`, {
      packageHash: prepared.packageHash,
      packageSha256: prepared.packageSha256,
      verification: prepared.verification.status,
      origin: prepared.origin.kind
    }, pluginId);
    return newAdapter;
  }

  async uninstall(pluginId: string, options: {preserveKV?: boolean; skipPersist?: boolean} = {}): Promise<boolean> {
    const adapter = this.adapters.get(pluginId);
    if(!adapter) return false;
    const preserveKV = options.preserveKV === true;
    await this.removeAdapter(pluginId, {preserveKV});
    this.installedMeta.delete(pluginId);
    if(this.persistence && !options.skipPersist) {
      try {
        await this.queuePersistence(async () => {
          await this.persistence!.deletePackage(pluginId);
          if(!preserveKV) await this.persistence!.clearPluginKV(pluginId);
        });
      } catch(error) {
        this.log('warn', `failed to remove persisted external plugin "${pluginId}": ${error instanceof Error ? error.message : String(error)}`, undefined, pluginId);
      }
      await this.flushPersistence();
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
    await this.persistPluginRecord(pluginId);
    return granted;
  }

  async revoke(pluginId: string, permissions: ExternalPermission[]): Promise<string[]> {
    const adapter = this.adapters.get(pluginId);
    if(!adapter) throw new ExternalRuntimeError('E_UNKNOWN_PLUGIN', `unknown external plugin "${pluginId}"`, {pluginId});
    const granted = adapter.revoke(permissions);
    await this.resyncPlugin(pluginId, true);
    await this.persistPluginRecord(pluginId);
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
    this.installedMeta.clear();
    try {
      await this.flushPersistence();
    } catch {}
    this.kvStore.setChangeListener(undefined);
    this.kvStore.clearAll({persist: false});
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
      kvQuota: () => this.kvStore.getQuota(),
      persistence: () => ({
        enabled: !!this.persistence,
        flush: () => this.flushPersistence(),
        export: (pluginId: string) => this.exportPackage(pluginId)
      }),
      index: this.indexManager.createDebugApi()
    };
  }
}

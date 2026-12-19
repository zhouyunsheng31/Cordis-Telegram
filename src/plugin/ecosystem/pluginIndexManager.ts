/*
 * P4b static signed plugin index manager.
 *
 * Works with a plain static index JSON document (injected locally or loaded
 * from a static HTTP(S) URL through the host's fetch; no backend service).
 * Responsibilities:
 *  - parse/validate the static index and resolve relative package URLs;
 *  - fetch package bytes and verify SHA-256 + detached Ed25519 signature
 *    against host-supplied trusted publisher keys (fail-closed);
 *  - install/update through the existing ExternalPluginRuntime (same sandbox,
 *    Capability Broker / default-deny grants, UI permission gating);
 *  - refuse version downgrades (and same-version hash conflicts);
 *  - require re-authorization for permissions added by an update (never
 *    auto-grant newly declared capabilities);
 *  - keep one previous safe version snapshot for explicit rollback
 *    (persisted via the runtime persistence meta store when available);
 *  - apply index revocations (uninstall matching installed versions and block
 *    future installs of revoked versions).
 */

import {ExternalRuntimeError} from '../sdk/external/errors';
import {isPlainObject, utf8ByteLength} from '../sdk/external/json';
import {validateGrantRequest} from '../sdk/external/permissions';
import type {
  ExternalPermission,
  ExternalPluginManifest
} from '../sdk/external/types';
import {compareVersions} from '../semver';
import {computePackageHash, normalizeExternalPackage} from '../runtime/external/localPackage';
import type {PersistedExternalPlugin} from '../runtime/external/persistence';
import type {ExternalPluginAdapter} from '../runtime/external/hostAdapter';
import type {ExternalPluginRuntime} from '../runtime/external/runtime';
import {
  isEntryRevoked,
  parseStaticIndex,
  resolveIndexEntryUrl,
  STATIC_INDEX_MAX_BYTES,
  type StaticIndexEntry,
  type StaticPluginIndex
} from './staticIndex';
import {
  normalizeTrustedPublisherKeys,
  sha256HexBytes,
  utf8Encode,
  verifyEd25519Signature,
  type TrustedPublisherKey
} from './signature';

export const EXTERNAL_INDEX_ROLLBACK_META_KEY = 'external-index-rollback';
export const EXTERNAL_INDEX_STATE_META_KEY = 'external-index-state';

export type ExternalStaticIndexOptions = {
  /** Inline index JSON string or object (local injection). */
  index?: string | object;
  /** Static index URL loaded through `fetch` (host-side). */
  indexUrl?: string;
  /** Host-trusted publisher public keys (never read from the index). */
  trustedPublisherKeys?: TrustedPublisherKey[] | Record<string, any>[];
  /** Require a valid Ed25519 signature on every index entry (default true). */
  requireSignature?: boolean;
  /** Custom fetch implementation (tests/embeddings); defaults to global fetch. */
  fetch?: typeof fetch;
  /** Optional base URL for resolving relative entry URLs when using inline JSON. */
  baseUrl?: string;
  /** Max package bytes accepted from the index (default 1 MiB). */
  maxPackageBytes?: number;
  /** Optional plugin ids installed from the index after load (default grants: []). */
  autoInstall?: string[];
};

export type StaticIndexInstallOptions = {
  version?: string;
  permissions?: ExternalPermission[];
  grantedPermissions?: ExternalPermission[];
};

export type StaticIndexInstallResult = {
  ok: true;
  pluginId: string;
  version: string;
  previousVersion?: string;
  updated: boolean;
  upToDate: boolean;
  grantedPermissions: string[];
  addedPermissions: string[];
  requiresReauthorization: boolean;
  adapter?: ExternalPluginAdapter;
};

export type StaticIndexRollbackResult = {
  ok: true;
  pluginId: string;
  version: string;
  previousVersion?: string;
  grantedPermissions: string[];
  adapter?: ExternalPluginAdapter;
};

export type StaticIndexSyncAction = {
  pluginId: string;
  version: string;
  action: 'uninstalled';
  reason: string;
};

export type StaticIndexListEntry = StaticIndexEntry & {
  installed: boolean;
  installedVersion?: string;
  upgradeAvailable: boolean;
  revokedEffective: boolean;
};

export type StaticIndexStatus = {
  loaded: boolean;
  indexUrl?: string;
  baseUrl?: string;
  indexId?: string;
  updatedAt?: string;
  sequence?: number;
  entryCount: number;
  trustedKeyIds: string[];
  requireSignature: boolean;
};

type VerifiedIndexPackage = {
  entry: StaticIndexEntry;
  resolvedUrl: string;
  rawPackage: any;
  manifest: ExternalPluginManifest;
  legacyHash?: string;
  packageSha256: string;
  verification: {status: 'verified' | 'unverified'; verifier: string; reason?: string};
  bytes: Uint8Array;
};

type ManagerLog = (level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: any) => void;

const DEFAULT_MAX_PACKAGE_BYTES = 1024 * 1024;
class ManagerMemoryMeta {
  private readonly map = new Map<string, any>();
  get(key: string) {
    return this.map.get(key);
  }
  set(key: string, value: any) {
    this.map.set(key, value);
  }
}

export class StaticPluginIndexManager {
  private readonly runtime: ExternalPluginRuntime;
  private readonly log?: ManagerLog;
  private fetchFn?: typeof fetch;
  private maxPackageBytes: number;
  private readonly memoryMeta: ManagerMemoryMeta;
  private trustedKeys = new Map<string, TrustedPublisherKey>();
  private requireSignature: boolean;
  private index: StaticPluginIndex | undefined;
  private indexUrl: string | undefined;
  private baseUrl: string | undefined;

  constructor(runtime: ExternalPluginRuntime, options: ExternalStaticIndexOptions = {}, log?: ManagerLog) {
    this.runtime = runtime;
    this.log = log;
    this.fetchFn = options.fetch;
    this.maxPackageBytes = typeof options.maxPackageBytes === 'number' && options.maxPackageBytes > 1024
      ? Math.floor(options.maxPackageBytes)
      : DEFAULT_MAX_PACKAGE_BYTES;
    this.requireSignature = options.requireSignature !== false;
    this.memoryMeta = new ManagerMemoryMeta();
    this.configure(options);
  }

  configure(options: ExternalStaticIndexOptions = {}): void {
    if(options.trustedPublisherKeys !== undefined) {
      this.setTrustedKeys(options.trustedPublisherKeys);
    }
    if(options.requireSignature !== undefined) this.requireSignature = options.requireSignature !== false;
    if(options.baseUrl !== undefined) this.baseUrl = String(options.baseUrl);
    if(options.fetch !== undefined) this.fetchFn = options.fetch;
    if(options.indexUrl !== undefined) this.indexUrl = String(options.indexUrl);
    if(options.maxPackageBytes !== undefined && Number.isFinite(options.maxPackageBytes) && options.maxPackageBytes > 1024) {
      this.maxPackageBytes = Math.floor(options.maxPackageBytes);
    }
  }

  setTrustedKeys(keys: TrustedPublisherKey[] | Record<string, any>[] | undefined): void {
    this.trustedKeys = new Map();
    let normalized: TrustedPublisherKey[];
    try {
      normalized = normalizeTrustedPublisherKeys(keys);
    } catch(error) {
      throw new ExternalRuntimeError('E_INVALID_PARAM', error instanceof Error ? error.message : String(error));
    }
    for(const key of normalized) this.trustedKeys.set(key.keyId, key);
  }

  getTrustedKeyIds(): string[] {
    return [...this.trustedKeys.keys()];
  }

  getIndex(): StaticPluginIndex | undefined {
    return this.index;
  }

  getStatus(): StaticIndexStatus {
    return {
      loaded: !!this.index,
      ...(this.indexUrl ? {indexUrl: this.indexUrl} : {}),
      ...(this.baseUrl ? {baseUrl: this.baseUrl} : {}),
      ...(this.index?.indexId ? {indexId: this.index.indexId} : {}),
      ...(this.index?.updatedAt ? {updatedAt: this.index.updatedAt} : {}),
      ...(this.index?.sequence !== undefined ? {sequence: this.index.sequence} : {}),
      entryCount: this.index?.plugins.length ?? 0,
      trustedKeyIds: this.getTrustedKeyIds(),
      requireSignature: this.requireSignature
    };
  }

  private persistence() {
    return this.runtime.getPersistence();
  }

  private async readMeta<T>(key: string, fallback: T): Promise<T> {
    const persistence = this.persistence();
    try {
      if(persistence) {
        const value = await persistence.getMeta<T>(key);
        return value === undefined ? fallback : value;
      }
      const value = this.memoryMeta.get(key);
      return value === undefined ? fallback : value;
    } catch {
      return fallback;
    }
  }

  private async writeMeta(key: string, value: any): Promise<void> {
    const persistence = this.persistence();
    try {
      if(persistence) await persistence.setMeta(key, value);
      else this.memoryMeta.set(key, value);
    } catch {}
  }

  /* ---------------------------------------------------------------------- */
  /* Loading index                                                           */
  /* ---------------------------------------------------------------------- */

  async loadIndexJson(input: string | object, options: {indexUrl?: string; baseUrl?: string} = {}): Promise<StaticPluginIndex> {
    if(typeof input === 'string' && utf8ByteLength(input) > STATIC_INDEX_MAX_BYTES) {
      throw new ExternalRuntimeError('E_INDEX_INVALID', `static index exceeds ${STATIC_INDEX_MAX_BYTES} bytes`);
    }
    const index = parseStaticIndex(input);
    if(index.sequence !== undefined) {
      const state = await this.readMeta<{sequence?: number}>(EXTERNAL_INDEX_STATE_META_KEY, {});
      if(typeof state.sequence === 'number' && index.sequence < state.sequence) {
        throw new ExternalRuntimeError(
          'E_INDEX_ROLLBACK',
          `static index sequence ${index.sequence} is older than the last applied sequence ${state.sequence}`,
          {sequence: index.sequence, lastSequence: state.sequence}
        );
      }
    }
    this.index = index;
    if(options.indexUrl !== undefined) this.indexUrl = options.indexUrl;
    if(options.baseUrl !== undefined) {
      this.baseUrl = options.baseUrl;
    } else if(options.indexUrl) {
      try {
        this.baseUrl = new URL('.', options.indexUrl).toString();
      } catch {
        this.baseUrl = options.indexUrl;
      }
    }
    if(index.sequence !== undefined) {
      await this.writeMeta(EXTERNAL_INDEX_STATE_META_KEY, {
        sequence: index.sequence,
        ...(index.indexId ? {indexId: index.indexId} : {}),
        ...(index.updatedAt ? {updatedAt: index.updatedAt} : {}),
        loadedAt: Date.now()
      });
    }
    this.log?.('info', `static index loaded: ${index.plugins.length} entry(ies)${index.indexId ? ` (${index.indexId})` : ''}`);
    return index;
  }

  async loadIndexFromUrl(url: string, options: {baseUrl?: string} = {}): Promise<StaticPluginIndex> {
    const fetchImpl = this.resolveFetch();
    if(!fetchImpl) throw new ExternalRuntimeError('E_INDEX_INVALID', 'fetch is unavailable for loading a static index URL');
    let response: Response;
    try {
      response = await fetchImpl(url, {cache: 'no-store'} as any);
    } catch(error) {
      throw new ExternalRuntimeError('E_INDEX_INVALID', `failed to fetch static index "${url}": ${error instanceof Error ? error.message : String(error)}`);
    }
    if(!response || response.ok === false) {
      throw new ExternalRuntimeError('E_INDEX_INVALID', `static index request failed (${response?.status ?? 'no response'}) for "${url}"`);
    }
    const text = await response.text();
    if(utf8ByteLength(text) > STATIC_INDEX_MAX_BYTES) {
      throw new ExternalRuntimeError('E_INDEX_INVALID', `static index exceeds ${STATIC_INDEX_MAX_BYTES} bytes`);
    }
    const finalUrl = (response as any).url || url;
    return this.loadIndexJson(text, {indexUrl: finalUrl, ...(options.baseUrl ? {baseUrl: options.baseUrl} : {})});
  }

  /** Load inline index or index URL from runtime options (called after boot restore). */
  async initialize(options: ExternalStaticIndexOptions): Promise<void> {
    this.configure(options);
    if(options.index !== undefined) {
      await this.loadIndexJson(options.index, {
        ...(options.indexUrl ? {indexUrl: options.indexUrl} : {}),
        ...(options.baseUrl ? {baseUrl: options.baseUrl} : {})
      });
    } else if(options.indexUrl !== undefined) {
      await this.loadIndexFromUrl(options.indexUrl, options.baseUrl ? {baseUrl: options.baseUrl} : {});
    }
    if(Array.isArray(options.autoInstall) && options.autoInstall.length) {
      for(const pluginId of options.autoInstall) {
        try {
          await this.installFromIndex(String(pluginId), {});
        } catch(error) {
          this.log?.('warn', `auto-install from static index failed for "${pluginId}": ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
  }

  private resolveFetch(): typeof fetch | undefined {
    if(this.fetchFn) return this.fetchFn;
    return typeof fetch === 'function' ? fetch.bind(globalThis) : undefined;
  }

  private requireIndex(): StaticPluginIndex {
    if(!this.index) throw new ExternalRuntimeError('E_INDEX_INVALID', 'no static index is loaded');
    return this.index;
  }

  private resolveBaseUrl(): string | undefined {
    if(this.baseUrl) return this.baseUrl;
    if(this.indexUrl) {
      try {
        return new URL('.', this.indexUrl).toString();
      } catch {
        return this.indexUrl;
      }
    }
    return undefined;
  }

  /* ---------------------------------------------------------------------- */
  /* Entry resolution / listing                                              */
  /* ---------------------------------------------------------------------- */

  resolveEntry(pluginId: string, version?: string): StaticIndexEntry {
    const index = this.requireIndex();
    if(version !== undefined) {
      const match = index.plugins.find((entry) => entry.id === pluginId && entry.version === version);
      if(!match) {
        throw new ExternalRuntimeError('E_PACKAGE_NOT_FOUND', `static index has no entry for ${pluginId}@${version}`);
      }
      return match;
    }
    const entries = index.plugins.filter((entry) => entry.id === pluginId);
    if(!entries.length) {
      throw new ExternalRuntimeError('E_PACKAGE_NOT_FOUND', `static index has no entry for plugin "${pluginId}"`);
    }
    const sorted = [...entries].sort((left, right) => compareVersions(right.version, left.version));
    const available = sorted.find((entry) => !entry.revoked && !isEntryRevoked(index, entry.id, entry.version).revoked);
    if(!available) {
      throw new ExternalRuntimeError('E_PLUGIN_REVOKED', `all indexed versions of "${pluginId}" are revoked`);
    }
    return available;
  }

  listEntries(): StaticIndexListEntry[] {
    const index = this.index;
    if(!index) return [];
    return index.plugins.map((entry) => {
      const adapter = this.runtime.getAdapter(entry.id);
      const installedVersion = adapter?.manifest.version;
      const revoked = !!entry.revoked || isEntryRevoked(index, entry.id, entry.version).revoked;
      const upgradeAvailable = !!installedVersion && compareVersions(entry.version, installedVersion) > 0 && !revoked;
      return {
        ...entry,
        ...(entry.permissions ? {permissions: [...entry.permissions]} : {}),
        installed: installedVersion === entry.version,
        ...(installedVersion ? {installedVersion} : {}),
        upgradeAvailable,
        revokedEffective: revoked
      };
    });
  }

  /* ---------------------------------------------------------------------- */
  /* Verification                                                            */
  /* ---------------------------------------------------------------------- */

  private async fetchPackageBytes(entry: StaticIndexEntry): Promise<{bytes: Uint8Array; resolvedUrl: string}> {
    const fetchImpl = this.resolveFetch();
    if(!fetchImpl) throw new ExternalRuntimeError('E_PACKAGE_NOT_FOUND', 'fetch is unavailable to download a package');
    const resolvedUrl = resolveIndexEntryUrl(entry, this.resolveBaseUrl());
    let response: Response;
    try {
      response = await fetchImpl(resolvedUrl, {cache: 'no-store'} as any);
    } catch(error) {
      throw new ExternalRuntimeError('E_PACKAGE_NOT_FOUND', `failed to fetch package "${resolvedUrl}": ${error instanceof Error ? error.message : String(error)}`);
    }
    if(!response || response.ok === false) {
      throw new ExternalRuntimeError('E_PACKAGE_NOT_FOUND', `package request failed (${response?.status ?? 'no response'}) for "${resolvedUrl}"`);
    }
    let bytes: Uint8Array;
    try {
      if(typeof (response as any).arrayBuffer === 'function') {
        bytes = new Uint8Array(await response.arrayBuffer());
      } else if(typeof (response as any).text === 'function') {
        bytes = utf8Encode(await response.text());
      } else {
        throw new Error('response has no readable body');
      }
    } catch(error) {
      throw new ExternalRuntimeError('E_PACKAGE_NOT_FOUND', `failed to read package body from "${resolvedUrl}": ${error instanceof Error ? error.message : String(error)}`);
    }
    if(bytes.byteLength > this.maxPackageBytes) {
      throw new ExternalRuntimeError(
        'E_MESSAGE_TOO_LARGE',
        `package resource exceeds ${this.maxPackageBytes} bytes`,
        {pluginId: entry.id, bytes: bytes.byteLength, maxPackageBytes: this.maxPackageBytes}
      );
    }
    if(entry.sizeBytes !== undefined && entry.sizeBytes !== bytes.byteLength) {
      throw new ExternalRuntimeError(
        'E_VERIFICATION_FAILED',
        `package size mismatch: expected ${entry.sizeBytes}, got ${bytes.byteLength}`,
        {pluginId: entry.id}
      );
    }
    return {bytes, resolvedUrl};
  }

  async verifyEntry(entry: StaticIndexEntry): Promise<VerifiedIndexPackage> {
    const index = this.requireIndex();
    const revocation = isEntryRevoked(index, entry.id, entry.version);
    if(revocation.revoked || entry.revoked) {
      throw new ExternalRuntimeError('E_PLUGIN_REVOKED', revocation.reason ?? entry.revokedReason ?? `plugin ${entry.id}@${entry.version} is revoked`);
    }
    const {bytes, resolvedUrl} = await this.fetchPackageBytes(entry);
    let actualSha: string;
    try {
      actualSha = await sha256HexBytes(bytes);
    } catch(error) {
      throw new ExternalRuntimeError('E_VERIFICATION_FAILED', `SHA-256 is unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }
    if(actualSha.toLowerCase() !== entry.sha256.toLowerCase()) {
      throw new ExternalRuntimeError(
        'E_VERIFICATION_FAILED',
        `package integrity mismatch for ${entry.id}@${entry.version}: expected ${entry.sha256}, got ${actualSha}`,
        {pluginId: entry.id, expected: entry.sha256, actual: actualSha}
      );
    }

    let verification: VerifiedIndexPackage['verification'];
    const hasSignature = typeof entry.signature === 'string' && entry.signature.length > 0;
    if(hasSignature) {
      if(!entry.publisherKeyId) {
        throw new ExternalRuntimeError('E_VERIFICATION_FAILED', `index entry ${entry.id}@${entry.version} has a signature but no publisherKeyId`);
      }
      const trusted = this.trustedKeys.get(entry.publisherKeyId);
      if(!trusted) {
        throw new ExternalRuntimeError(
          'E_VERIFICATION_FAILED',
          `publisher key "${entry.publisherKeyId}" is not trusted by this host`,
          {pluginId: entry.id, publisherKeyId: entry.publisherKeyId}
        );
      }
      const verified = await verifyEd25519Signature(trusted.publicKey, entry.signature, bytes, {format: trusted.format ?? 'auto'});
      if(!verified.ok) {
        throw new ExternalRuntimeError(
          'E_VERIFICATION_FAILED',
          `signature verification failed for ${entry.id}@${entry.version}: ${verified.reason ?? 'invalid signature'}`,
          {pluginId: entry.id, publisherKeyId: entry.publisherKeyId}
        );
      }
      verification = {
        status: 'verified',
        verifier: `static-index:ed25519:${entry.publisherKeyId}`,
        reason: 'sha256 + ed25519 signature verified against trusted publisher key'
      };
    } else if(this.requireSignature) {
      throw new ExternalRuntimeError(
        'E_VERIFICATION_FAILED',
        `index entry ${entry.id}@${entry.version} is unsigned; signatures are required by this host`,
        {pluginId: entry.id}
      );
    } else {
      verification = {
        status: 'unverified',
        verifier: 'static-index:unsigned',
        reason: 'unsigned index entry accepted because requireSignature=false'
      };
    }

    let parsed: any;
    try {
      parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    } catch(error) {
      throw new ExternalRuntimeError('E_MANIFEST_INVALID', `package JSON is invalid: ${error instanceof Error ? error.message : String(error)}`);
    }
    if(!isPlainObject(parsed)) {
      throw new ExternalRuntimeError('E_MANIFEST_INVALID', 'package resource must be a JSON object {manifest, source}');
    }
    const normalizedPackage = normalizeExternalPackage(parsed, {hostVersion: this.runtime.getHostVersion()});
    const manifest = normalizedPackage.manifest;
    if(manifest.id !== entry.id) {
      throw new ExternalRuntimeError('E_MANIFEST_INVALID', `index entry id "${entry.id}" does not match package manifest id "${manifest.id}"`);
    }
    if(manifest.version !== entry.version) {
      throw new ExternalRuntimeError('E_MANIFEST_INVALID', `index entry version "${entry.version}" does not match package manifest version "${manifest.version}"`);
    }
    if(entry.apiVersion !== undefined && manifest.apiVersion !== entry.apiVersion) {
      throw new ExternalRuntimeError('E_INDEX_INVALID', `index entry apiVersion "${entry.apiVersion}" does not match package manifest apiVersion "${manifest.apiVersion}"`);
    }
    if(entry.permissions !== undefined) {
      const expected = [...entry.permissions].sort();
      const actual = [...(manifest.permissions ?? [])].sort();
      if(expected.length !== actual.length || expected.some((permission, index) => permission !== actual[index])) {
        throw new ExternalRuntimeError(
          'E_INDEX_INVALID',
          `index entry permissions for ${entry.id}@${entry.version} do not match the package manifest.permissions`
        );
      }
    }

    const legacyHash = await computePackageHash(manifest, normalizedPackage.source);
    const rawPackage: any = {
      manifest: normalizedPackage.manifest,
      source: normalizedPackage.source,
      origin: {kind: 'static-index', url: resolvedUrl, indexEntryId: `${entry.id}@${entry.version}`}
    };
    if(entry.signature) {
      rawPackage.signature = {
        algorithm: 'ed25519',
        value: entry.signature,
        ...(entry.publisherKeyId ? {publisherKeyId: entry.publisherKeyId} : {})
      };
    }
    if(legacyHash) rawPackage.integrity = {sha256: legacyHash};

    return {
      entry,
      resolvedUrl,
      rawPackage,
      manifest,
      ...(legacyHash ? {legacyHash} : {}),
      packageSha256: actualSha.toLowerCase(),
      verification,
      bytes
    };
  }

  /* ---------------------------------------------------------------------- */
  /* Install / update / rollback / revoke sync                               */
  /* ---------------------------------------------------------------------- */

  private assertExplicitGrants(declared: Set<string>, requested: ExternalPermission[] | undefined): ExternalPermission[] {
    if(!requested) return [];
    if(!Array.isArray(requested)) {
      throw new ExternalRuntimeError('E_INVALID_PARAM', 'permissions must be an array of capability strings');
    }
    const error = validateGrantRequest(declared, requested);
    if(error) {
      throw new ExternalRuntimeError(
        error.code === 'E_PERMISSION_NOT_DECLARED' ? 'E_PERMISSION_NOT_DECLARED' : (error.code ?? 'E_PERMISSION_DENIED'),
        `Cannot grant capability "${error.permission}": ${error.reason}`,
        {permission: error.permission, capability: error.capability}
      );
    }
    return [...new Set(requested)];
  }

  async installFromIndex(pluginId: string, options: StaticIndexInstallOptions = {}): Promise<StaticIndexInstallResult> {
    const entry = this.resolveEntry(pluginId, options.version);
    const verified = await this.verifyEntry(entry);
    const manifest = verified.manifest;
    const declared = new Set<string>([...(manifest.permissions ?? []), ...(manifest.optionalPermissions ?? [])]);
    const explicit = this.assertExplicitGrants(declared, options.permissions ?? options.grantedPermissions);

    const existing = this.runtime.getAdapter(pluginId);
    if(existing) {
      const installedVersion = existing.manifest.version;
      const cmp = compareVersions(manifest.version, installedVersion);
      if(cmp < 0) {
        throw new ExternalRuntimeError(
          'E_VERSION_DOWNGRADE',
          `refusing downgrade of "${pluginId}" from ${installedVersion} to ${manifest.version}`,
          {pluginId, installedVersion, candidateVersion: manifest.version}
        );
      }
      if(cmp === 0) {
        const record = existing.getInstallRecord();
        const sameBytes = record.packageSha256
          ? record.packageSha256.toLowerCase() === verified.packageSha256
          : (!!record.packageHash && !!verified.legacyHash && record.packageHash === verified.legacyHash);
        if(!sameBytes) {
          throw new ExternalRuntimeError(
            'E_VERSION_CONFLICT',
            `version ${manifest.version} of "${pluginId}" is already installed with different content`,
            {pluginId, version: manifest.version}
          );
        }
        const granted = existing.broker.listGranted();
        return {
          ok: true,
          pluginId,
          version: manifest.version,
          previousVersion: installedVersion,
          updated: false,
          upToDate: true,
          grantedPermissions: granted,
          addedPermissions: [],
          requiresReauthorization: false,
          adapter: existing
        };
      }

      const previous = this.runtime.exportPackage(pluginId);
      if(!previous) {
        throw new ExternalRuntimeError('E_INVALID_PARAM', `cannot snapshot current package for "${pluginId}" before update`);
      }
      const previousDeclared = new Set<string>([
        ...(previous.declaredPermissions ?? []),
        ...(previous.optionalPermissions ?? [])
      ]);
      const addedPermissions = [...declared].filter((permission) => !previousDeclared.has(permission));
      const carried = previous.grantedPermissions.filter((permission) => declared.has(permission));
      const granted = [...new Set([...carried, ...explicit])];
      const requiresReauthorization = addedPermissions.some((permission) => !granted.includes(permission));

      const adapter = await this.runtime.replacePackage(verified.rawPackage, {
        grantedPermissions: granted,
        origin: verified.rawPackage.origin,
        verification: verified.verification,
        packageSha256: verified.packageSha256,
        installedAt: Date.now()
      });
      await this.saveRollbackSnapshot(pluginId, previous);
      this.log?.('info', `static index updated ${pluginId}: ${installedVersion} -> ${manifest.version}; new permissions: ${addedPermissions.join(', ') || 'none'}`);
      return {
        ok: true,
        pluginId,
        version: manifest.version,
        previousVersion: installedVersion,
        updated: true,
        upToDate: false,
        grantedPermissions: granted,
        addedPermissions,
        requiresReauthorization,
        adapter
      };
    }

    const adapter = await this.runtime.installPackage(verified.rawPackage, {
      grantedPermissions: explicit,
      origin: verified.rawPackage.origin,
      verification: verified.verification,
      packageSha256: verified.packageSha256,
      installedAt: Date.now()
    });
    const declaredAll = [...declared];
    const requiresReauthorization = declaredAll.some((permission) => !explicit.includes(permission as ExternalPermission));
    this.log?.('info', `static index installed ${pluginId}@${manifest.version} (granted: ${explicit.join(', ') || 'none'})`);
    return {
      ok: true,
      pluginId,
      version: manifest.version,
      updated: false,
      upToDate: false,
      grantedPermissions: explicit,
      addedPermissions: declaredAll,
      requiresReauthorization,
      adapter
    };
  }

  private async saveRollbackSnapshot(pluginId: string, snapshot: PersistedExternalPlugin): Promise<void> {
    const snapshots = await this.readMeta<Record<string, PersistedExternalPlugin>>(EXTERNAL_INDEX_ROLLBACK_META_KEY, {});
    const next = {...(snapshots && typeof snapshots === 'object' ? snapshots : {}), [pluginId]: snapshot};
    await this.writeMeta(EXTERNAL_INDEX_ROLLBACK_META_KEY, next);
  }

  private async clearRollbackSnapshot(pluginId: string): Promise<void> {
    const snapshots = await this.readMeta<Record<string, PersistedExternalPlugin>>(EXTERNAL_INDEX_ROLLBACK_META_KEY, {});
    if(!snapshots || typeof snapshots !== 'object' || !(pluginId in snapshots)) return;
    const next = {...snapshots};
    delete next[pluginId];
    await this.writeMeta(EXTERNAL_INDEX_ROLLBACK_META_KEY, next);
  }

  async getRollbackSnapshot(pluginId: string): Promise<PersistedExternalPlugin | undefined> {
    const snapshots = await this.readMeta<Record<string, PersistedExternalPlugin>>(EXTERNAL_INDEX_ROLLBACK_META_KEY, {});
    return snapshots?.[pluginId];
  }

  async rollback(pluginId: string): Promise<StaticIndexRollbackResult> {
    const snapshot = await this.getRollbackSnapshot(pluginId);
    if(!snapshot) {
      throw new ExternalRuntimeError('E_NO_ROLLBACK', `no previous safe version is saved for "${pluginId}"`);
    }
    const version = snapshot.manifest.version;
    const revocation = isEntryRevoked(this.index, pluginId, version);
    if(revocation.revoked) {
      throw new ExternalRuntimeError('E_PLUGIN_REVOKED', revocation.reason ?? `version ${version} of "${pluginId}" is revoked`);
    }
    let legacyHash: string | undefined;
    try {
      legacyHash = await computePackageHash(snapshot.manifest, snapshot.source);
    } catch {}
    if(snapshot.packageHash && legacyHash && snapshot.packageHash !== legacyHash) {
      throw new ExternalRuntimeError('E_VERIFICATION_FAILED', `saved rollback snapshot for "${pluginId}" failed integrity check`);
    }
    const rawPackage: any = {
      manifest: snapshot.manifest,
      source: snapshot.source,
      ...(snapshot.origin ? {origin: snapshot.origin} : {}),
      ...(snapshot.signature ? {signature: snapshot.signature} : {})
    };
    if(legacyHash) rawPackage.integrity = {sha256: legacyHash};
    const options = {
      grantedPermissions: snapshot.grantedPermissions ?? [],
      origin: snapshot.origin,
      verification: snapshot.verification ?? {status: 'unverified' as const, verifier: 'rollback', reason: 'restored saved snapshot'},
      ...(snapshot.packageSha256 ? {packageSha256: snapshot.packageSha256} : {}),
      installedAt: snapshot.installedAt ?? Date.now()
    };
    const current = this.runtime.getAdapter(pluginId);
    const previousVersion = current?.manifest.version;
    const adapter = current
      ? await this.runtime.replacePackage(rawPackage, options)
      : await this.runtime.installPackage(rawPackage, options);
    await this.clearRollbackSnapshot(pluginId);
    this.log?.('info', `rolled back ${pluginId}: ${previousVersion ?? '(none)'} -> ${version}`);
    return {
      ok: true,
      pluginId,
      version,
      ...(previousVersion ? {previousVersion} : {}),
      grantedPermissions: [...(snapshot.grantedPermissions ?? [])],
      adapter
    };
  }

  async syncFromIndex(): Promise<{revoked: StaticIndexSyncAction[]}> {
    const index = this.requireIndex();
    const actions: StaticIndexSyncAction[] = [];
    for(const adapter of [...this.runtime.listAdapters()]) {
      const pluginId = adapter.pluginId;
      const version = adapter.manifest.version;
      const revocation = isEntryRevoked(index, pluginId, version);
      const entryDecision = index.plugins.find((entry) => entry.id === pluginId && entry.version === version && entry.revoked);
      if(revocation.revoked || entryDecision?.revoked) {
        const reason = revocation.reason ?? entryDecision?.revokedReason ?? 'revoked by static index';
        await this.runtime.uninstall(pluginId);
        await this.clearRollbackSnapshot(pluginId);
        actions.push({pluginId, version, action: 'uninstalled', reason});
        this.log?.('warn', `revoked plugin uninstalled: ${pluginId}@${version} (${reason})`);
      }
    }
    return {revoked: actions};
  }

  async uninstall(pluginId: string): Promise<boolean> {
    const removed = await this.runtime.uninstall(pluginId);
    await this.clearRollbackSnapshot(pluginId);
    return removed;
  }

  createDebugApi(): any {
    return {
      load: (input: string | object, options?: {indexUrl?: string; baseUrl?: string}) => this.loadIndexJson(input, options),
      loadUrl: (url: string, options?: {baseUrl?: string}) => this.loadIndexFromUrl(url, options),
      configure: (options: ExternalStaticIndexOptions) => {
        this.configure(options);
        return this.getStatus();
      },
      status: () => this.getStatus(),
      list: () => this.listEntries(),
      verify: (pluginId: string, version?: string) => this.verifyEntry(this.resolveEntry(pluginId, version)).then((verified) => ({
        id: verified.manifest.id,
        version: verified.manifest.version,
        packageSha256: verified.packageSha256,
        verification: verified.verification,
        url: verified.resolvedUrl
      })),
      install: (pluginId: string, options?: StaticIndexInstallOptions) => this.installFromIndex(pluginId, options),
      update: (pluginId: string, options?: StaticIndexInstallOptions) => this.installFromIndex(pluginId, options),
      rollback: (pluginId: string) => this.rollback(pluginId),
      sync: () => this.syncFromIndex(),
      uninstall: (pluginId: string) => this.uninstall(pluginId),
      rollbackSnapshot: (pluginId: string) => this.getRollbackSnapshot(pluginId)
    };
  }
}


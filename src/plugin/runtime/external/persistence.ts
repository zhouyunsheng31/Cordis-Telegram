/*
 * Persistence layer for external plugins (P4b).
 *
 * Two pieces of host-owned state survive reloads/restarts:
 *  - installed local/static-index packages: manifest + entry source + host
 *    install record (origin, verification, grants). The manifest/source is
 *    exactly what the host verified at install time; nothing is re-fetched
 *    at boot.
 *  - external plugin private KV (quota-checked when loaded).
 *  - small host metadata (rollback snapshots, last static-index sequence).
 *
 * IndexedDB is the primary backend (`tweb-external-plugins` database). When
 * IndexedDB is unavailable (old browsers, private mode, tests) a localStorage
 * backend with the same shape is used. Config patch persistence
 * (`tweb.plugins.config`) is unchanged.
 */

import type {
  ExternalInstallVerification,
  ExternalPackageOrigin,
  ExternalPermission,
  ExternalPluginManifest,
  ExternalPluginSignature
} from '../../sdk/external/types';

export const EXTERNAL_PERSISTENCE_DB_NAME = 'tweb-external-plugins';
export const EXTERNAL_PERSISTENCE_DB_VERSION = 1;
export const EXTERNAL_PERSISTENCE_LOCAL_STORAGE_KEY = 'tweb.external-plugins.store';

export type PersistedExternalPlugin = {
  schemaVersion: 1;
  pluginId: string;
  manifest: ExternalPluginManifest;
  source: string;
  origin?: ExternalPackageOrigin;
  integrity?: {sha256?: string};
  signature?: ExternalPluginSignature;
  installedAt: number;
  packageHash?: string;
  packageSha256?: string;
  verification?: ExternalInstallVerification;
  declaredPermissions: string[];
  optionalPermissions: string[];
  grantedPermissions: ExternalPermission[];
};

export type PersistedExternalKVEntry = {
  pluginId: string;
  key: string;
  value: any;
};

export type PersistedMetaValue = any;

export interface ExternalPluginPersistence {
  listPackages(): Promise<PersistedExternalPlugin[]>;
  getPackage(pluginId: string): Promise<PersistedExternalPlugin | undefined>;
  putPackage(record: PersistedExternalPlugin): Promise<void>;
  deletePackage(pluginId: string): Promise<void>;
  listKVEntries(): Promise<PersistedExternalKVEntry[]>;
  setKVEntry(pluginId: string, key: string, value: any): Promise<void>;
  deleteKVEntry(pluginId: string, key: string): Promise<void>;
  clearPluginKV(pluginId: string): Promise<void>;
  getMeta<T = PersistedMetaValue>(key: string): Promise<T | undefined>;
  setMeta(key: string, value: PersistedMetaValue): Promise<void>;
  deleteMeta(key: string): Promise<void>;
}

function cloneRecord<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

function requestToPromise<T = any>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export class IndexedDBExternalPersistence implements ExternalPluginPersistence {
  private readonly dbName: string;
  private readonly version: number;
  private readonly factory: IDBFactory | undefined;
  private dbPromise: Promise<IDBDatabase> | undefined;

  constructor(options: {dbName?: string; version?: number; factory?: IDBFactory} = {}) {
    this.dbName = options.dbName ?? EXTERNAL_PERSISTENCE_DB_NAME;
    this.version = options.version ?? EXTERNAL_PERSISTENCE_DB_VERSION;
    this.factory = options.factory ?? (typeof indexedDB !== 'undefined' ? indexedDB : undefined);
  }

  private open(): Promise<IDBDatabase> {
    if(this.dbPromise) return this.dbPromise;
    if(!this.factory) return Promise.reject(new Error('IndexedDB is unavailable'));
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = this.factory!.open(this.dbName, this.version);
      } catch(error) {
        reject(error);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if(!db.objectStoreNames.contains('packages')) {
          db.createObjectStore('packages', {keyPath: 'pluginId'});
        }
        if(!db.objectStoreNames.contains('kv')) {
          db.createObjectStore('kv', {keyPath: 'id'});
        }
        if(!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', {keyPath: 'key'});
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          try {
            db.close();
          } catch {}
          this.dbPromise = undefined;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
      request.onblocked = () => reject(new Error('IndexedDB open blocked'));
    });
    return this.dbPromise;
  }

  private async withStore<T>(storeName: 'packages' | 'kv' | 'meta', mode: IDBTransactionMode, fn: (store: IDBObjectStore) => Promise<T> | T): Promise<T> {
    const db = await this.open();
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const result = await fn(store);
    await transactionDone(tx);
    return result;
  }

  async listPackages(): Promise<PersistedExternalPlugin[]> {
    const all = await this.withStore('packages', 'readonly', (store) => requestToPromise(store.getAll()));
    return (all ?? []).filter((item: any) => item && typeof item.pluginId === 'string');
  }

  async getPackage(pluginId: string): Promise<PersistedExternalPlugin | undefined> {
    const record = await this.withStore('packages', 'readonly', (store) => requestToPromise(store.get(pluginId)));
    return record || undefined;
  }

  async putPackage(record: PersistedExternalPlugin): Promise<void> {
    const data = cloneRecord(record) as any;
    delete data.id;
    await this.withStore('packages', 'readwrite', (store) => {
      store.put(data);
    });
  }

  async deletePackage(pluginId: string): Promise<void> {
    await this.withStore('packages', 'readwrite', (store) => {
      store.delete(pluginId);
    });
  }

  async listKVEntries(): Promise<PersistedExternalKVEntry[]> {
    const all = await this.withStore('kv', 'readonly', (store) => requestToPromise(store.getAll()));
    return (all ?? [])
      .filter((entry: any) => entry && typeof entry.pluginId === 'string' && typeof entry.key === 'string')
      .map((entry: any) => ({pluginId: entry.pluginId, key: entry.key, value: entry.value}));
  }

  async setKVEntry(pluginId: string, key: string, value: any): Promise<void> {
    const id = `${pluginId}\u0000${key}`;
    await this.withStore('kv', 'readwrite', (store) => {
      store.put({id, pluginId, key, value: cloneRecord(value)});
    });
  }

  async deleteKVEntry(pluginId: string, key: string): Promise<void> {
    const id = `${pluginId}\u0000${key}`;
    await this.withStore('kv', 'readwrite', (store) => {
      store.delete(id);
    });
  }

  async clearPluginKV(pluginId: string): Promise<void> {
    const entries = await this.listKVEntries();
    const keys = entries.filter((entry) => entry.pluginId === pluginId).map((entry) => `${entry.pluginId}\u0000${entry.key}`);
    if(!keys.length) return;
    await this.withStore('kv', 'readwrite', (store) => {
      for(const id of keys) store.delete(id);
    });
  }

  async getMeta<T = PersistedMetaValue>(key: string): Promise<T | undefined> {
    const row = await this.withStore('meta', 'readonly', (store) => requestToPromise(store.get(key)));
    return row ? row.value as T : undefined;
  }

  async setMeta(key: string, value: PersistedMetaValue): Promise<void> {
    await this.withStore('meta', 'readwrite', (store) => {
      store.put({key, value: cloneRecord(value)});
    });
  }

  async deleteMeta(key: string): Promise<void> {
    await this.withStore('meta', 'readwrite', (store) => {
      store.delete(key);
    });
  }

  close(): void {
    const pending = this.dbPromise;
    this.dbPromise = undefined;
    pending?.then((db) => {
      try {
        db.close();
      } catch {}
    }).catch(() => {});
  }
}

type LocalStorageEnvelope = {
  version: 1;
  packages: Record<string, PersistedExternalPlugin>;
  kv: Record<string, Record<string, any>>;
  meta: Record<string, any>;
};

function emptyEnvelope(): LocalStorageEnvelope {
  return {version: 1, packages: {}, kv: {}, meta: {}};
}

export class LocalStorageExternalPersistence implements ExternalPluginPersistence {
  private readonly storage: Storage | undefined;
  private readonly storageKey: string;

  constructor(options: {storage?: Storage; key?: string} = {}) {
    this.storage = options.storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    this.storageKey = options.key ?? EXTERNAL_PERSISTENCE_LOCAL_STORAGE_KEY;
  }

  private read(): LocalStorageEnvelope {
    if(!this.storage) return emptyEnvelope();
    try {
      const raw = this.storage.getItem(this.storageKey);
      if(!raw) return emptyEnvelope();
      const parsed = JSON.parse(raw);
      if(!parsed || typeof parsed !== 'object') return emptyEnvelope();
      return {
        version: 1,
        packages: parsed.packages && typeof parsed.packages === 'object' ? parsed.packages : {},
        kv: parsed.kv && typeof parsed.kv === 'object' ? parsed.kv : {},
        meta: parsed.meta && typeof parsed.meta === 'object' ? parsed.meta : {}
      };
    } catch {
      return emptyEnvelope();
    }
  }

  private write(data: LocalStorageEnvelope): void {
    if(!this.storage) throw new Error('localStorage is unavailable');
    this.storage.setItem(this.storageKey, JSON.stringify(data));
  }

  async listPackages(): Promise<PersistedExternalPlugin[]> {
    const data = this.read();
    return Object.values(data.packages).filter((item) => item && typeof item.pluginId === 'string');
  }

  async getPackage(pluginId: string): Promise<PersistedExternalPlugin | undefined> {
    return this.read().packages[pluginId];
  }

  async putPackage(record: PersistedExternalPlugin): Promise<void> {
    const data = this.read();
    data.packages[record.pluginId] = cloneRecord(record);
    this.write(data);
  }

  async deletePackage(pluginId: string): Promise<void> {
    const data = this.read();
    delete data.packages[pluginId];
    this.write(data);
  }

  async listKVEntries(): Promise<PersistedExternalKVEntry[]> {
    const data = this.read();
    const result: PersistedExternalKVEntry[] = [];
    for(const [pluginId, entries] of Object.entries(data.kv)) {
      if(!entries || typeof entries !== 'object') continue;
      for(const [key, value] of Object.entries(entries)) result.push({pluginId, key, value});
    }
    return result;
  }

  async setKVEntry(pluginId: string, key: string, value: any): Promise<void> {
    const data = this.read();
    if(!data.kv[pluginId] || typeof data.kv[pluginId] !== 'object') data.kv[pluginId] = {};
    data.kv[pluginId][key] = cloneRecord(value);
    this.write(data);
  }

  async deleteKVEntry(pluginId: string, key: string): Promise<void> {
    const data = this.read();
    const entries = data.kv[pluginId];
    if(!entries) return;
    delete entries[key];
    if(!Object.keys(entries).length) delete data.kv[pluginId];
    this.write(data);
  }

  async clearPluginKV(pluginId: string): Promise<void> {
    const data = this.read();
    if(!(pluginId in data.kv)) return;
    delete data.kv[pluginId];
    this.write(data);
  }

  async getMeta<T = PersistedMetaValue>(key: string): Promise<T | undefined> {
    return this.read().meta[key] as T | undefined;
  }

  async setMeta(key: string, value: PersistedMetaValue): Promise<void> {
    const data = this.read();
    data.meta[key] = cloneRecord(value);
    this.write(data);
  }

  async deleteMeta(key: string): Promise<void> {
    const data = this.read();
    delete data.meta[key];
    this.write(data);
  }
}

/**
 * IndexedDB first, localStorage fallback: tries to open/read IndexedDB once;
 * any open/runtime failure degrades to the localStorage backend instead of
 * breaking boot.
 */
export class AutoExternalPersistence implements ExternalPluginPersistence {
  private backend: ExternalPluginPersistence | undefined;
  private backendPromise: Promise<ExternalPluginPersistence> | undefined;
  private readonly primary: ExternalPluginPersistence;
  private readonly fallback: ExternalPluginPersistence;

  constructor(options: {idb?: IndexedDBExternalPersistence; localStorage?: LocalStorageExternalPersistence} = {}) {
    this.primary = options.idb ?? new IndexedDBExternalPersistence();
    this.fallback = options.localStorage ?? new LocalStorageExternalPersistence();
  }

  private async ensure(): Promise<ExternalPluginPersistence> {
    if(this.backend) return this.backend;
    if(!this.backendPromise) {
      this.backendPromise = (async () => {
        try {
          await this.primary.listPackages();
          this.backend = this.primary;
        } catch {
          this.backend = this.fallback;
        }
        return this.backend!;
      })();
    }
    return this.backendPromise;
  }

  private async run<T>(op: (backend: ExternalPluginPersistence) => Promise<T>): Promise<T> {
    const backend = await this.ensure();
    try {
      return await op(backend);
    } catch(error) {
      if(backend !== this.fallback) {
        this.backend = this.fallback;
        return op(this.fallback);
      }
      throw error;
    }
  }

  async listPackages() { return this.run((b) => b.listPackages()); }
  async getPackage(pluginId: string) { return this.run((b) => b.getPackage(pluginId)); }
  async putPackage(record: PersistedExternalPlugin) { return this.run((b) => b.putPackage(record)); }
  async deletePackage(pluginId: string) { return this.run((b) => b.deletePackage(pluginId)); }
  async listKVEntries() { return this.run((b) => b.listKVEntries()); }
  async setKVEntry(pluginId: string, key: string, value: any) { return this.run((b) => b.setKVEntry(pluginId, key, value)); }
  async deleteKVEntry(pluginId: string, key: string) { return this.run((b) => b.deleteKVEntry(pluginId, key)); }
  async clearPluginKV(pluginId: string) { return this.run((b) => b.clearPluginKV(pluginId)); }
  async getMeta<T = PersistedMetaValue>(key: string) { return this.run((b) => b.getMeta<T>(key)); }
  async setMeta(key: string, value: PersistedMetaValue) { return this.run((b) => b.setMeta(key, value)); }
  async deleteMeta(key: string) { return this.run((b) => b.deleteMeta(key)); }
}

/** In-memory persistence (tests / embedders without browser storage). */
export class MemoryExternalPersistence implements ExternalPluginPersistence {
  private packages = new Map<string, PersistedExternalPlugin>();
  private kv = new Map<string, any>();
  private meta = new Map<string, any>();

  async listPackages() { return [...this.packages.values()].map(cloneRecord); }
  async getPackage(pluginId: string) { const record = this.packages.get(pluginId); return record ? cloneRecord(record) : undefined; }
  async putPackage(record: PersistedExternalPlugin) { this.packages.set(record.pluginId, cloneRecord(record)); }
  async deletePackage(pluginId: string) { this.packages.delete(pluginId); }
  async listKVEntries() {
    const result: PersistedExternalKVEntry[] = [];
    for(const [id, value] of this.kv) {
      const sep = id.indexOf('\u0000');
      if(sep < 0) continue;
      result.push({pluginId: id.slice(0, sep), key: id.slice(sep + 1), value: cloneRecord(value)});
    }
    return result;
  }
  async setKVEntry(pluginId: string, key: string, value: any) { this.kv.set(`${pluginId}\u0000${key}`, cloneRecord(value)); }
  async deleteKVEntry(pluginId: string, key: string) { this.kv.delete(`${pluginId}\u0000${key}`); }
  async clearPluginKV(pluginId: string) {
    const prefix = `${pluginId}\u0000`;
    for(const id of [...this.kv.keys()]) if(id.startsWith(prefix)) this.kv.delete(id);
  }
  async getMeta<T = PersistedMetaValue>(key: string) { return this.meta.get(key) as T | undefined; }
  async setMeta(key: string, value: PersistedMetaValue) { this.meta.set(key, cloneRecord(value)); }
  async deleteMeta(key: string) { this.meta.delete(key); }
}

export function createDefaultExternalPersistence(): ExternalPluginPersistence {
  return new AutoExternalPersistence();
}


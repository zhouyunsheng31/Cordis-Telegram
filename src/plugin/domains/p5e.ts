/*
 * P5e (P5.5) domain service implementations: kernel-gap services (i18n,
 * theme, storage backends, worker bridge, telemetry) and remaining business
 * domains (stories viewer/albums/stealth, group calls, RTMP, premium, stars
 * balance, profiles, boosts).
 *
 * Every service adds real local behaviour (caches with TTL, in-flight dedupe,
 * state machines, persisted stores, request/response protocol, ring buffers)
 * on top of guarded tweb managers/helpers. Missing managers or storage never
 * throw into the caller.
 */

import insertStory from '@appManagers/utils/stories/insertStory';
import StoriesCacheType from '@appManagers/utils/stories/cacheType';
import {scaleToChunkTime, RTMP_MAX_ABS_SCALE} from '@lib/rtmp/utils';
import type {
  BoostsService,
  GroupCallsService,
  LangPackService,
  PremiumService,
  ProfilesService,
  RtmpService,
  StarsBalanceService,
  StorageCacheService,
  StorageIndexedDBService,
  StorageRuntimeService,
  StoriesAlbumsService,
  StoriesStealthService,
  StoriesViewerService,
  TelemetryService,
  ThemeCoreService,
  WorkerPortService
} from '../services/defs/p5e';
import {
  createInFlightMap,
  getLocalStorageApi,
  getManager,
  getRoot,
  LruTtlCache,
  safeAwaitCall,
  safeCall,
  safeEmit,
  toBoolean,
  toInt,
  type DomainDeps
} from './shared';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function makeTracker() {
  let calls = 0;
  let errors = 0;
  let lastError: string | undefined;
  return {
    track<T>(fn: () => T, fallback: T): T {
      calls++;
      try {
        return fn();
      } catch(error) {
        errors++;
        lastError = errorMessage(error);
        return fallback;
      }
    },
    fail(error: unknown) {
      errors++;
      lastError = errorMessage(error);
    },
    stats() {
      return {calls, errors, lastError};
    }
  };
}

async function trackedAsync<T>(tracker: ReturnType<typeof makeTracker>, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch(error) {
    tracker.fail(error);
    return undefined;
  }
}

/* -------------------------------------------------------------------------- */
/* svc.langpack — lang.pack                                                    */
/* -------------------------------------------------------------------------- */

export type LangPackConfig = {cacheLimit: number; cacheTtlMs: number};

export function normalizeLangPackConfig(config: Record<string, any> = {}): LangPackConfig {
  return {
    cacheLimit: toInt(config.cacheLimit, 32, 0, 256),
    cacheTtlMs: toInt(config.cacheTtlMs, 10 * 60 * 1000, 0, 24 * 60 * 60 * 1000)
  };
}

export function createLangPackDomain(deps: DomainDeps): LangPackService & {dispose(): void} {
  const config = normalizeLangPackConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.cacheLimit, config.cacheTtlMs, now);
  const inFlight = createInFlightMap<any>();
  const tracker = makeTracker();

  const manager = () => getManager(deps.getRootScope, 'appLangPackManager');
  const langPackName = () => {
    const root = getRoot(deps.getRootScope);
    return (root && typeof root.langPack === 'string' && root.langPack) || 'web';
  };
  const getCurrentLangCode = () => {
    const root = getRoot(deps.getRootScope);
    const code = root && (root.langPackCode || root.langCode);
    return typeof code === 'string' && code ? code : 'en';
  };

  const getStringsFromCache = (langCode: string, keys: string[]) => {
    const out: Array<{key: string; value: string}> = [];
    for(const key of keys) {
      const value = cache.get(`str:${langCode}:${key}`);
      if(typeof value !== 'string') return undefined;
      out.push({key, value});
    }
    return out;
  };

  return {
    getCurrentLangCode,
    getCachedString(langCode, key) {
      const value = cache.get(`str:${langCode}:${key}`);
      return typeof value === 'string' ? value : undefined;
    },
    getLangPack(langCode, langPack) {
      const code = langCode || getCurrentLangCode();
      const pack = langPack || langPackName();
      const key = `pack:${code}:${pack}`;
      const cached = cache.get(key);
      if(cached !== undefined) return cached;
      const pending = inFlight.get(key);
      if(pending) return pending;
      const promise = trackedAsync(tracker, async() => {
        const result = await safeAwaitCall(manager(), 'getLangPack', [code, pack]);
        if(result !== undefined) {
          cache.set(key, result);
          if(result && typeof result === 'object') {
            const strings = result.strings ?? result;
            if(Array.isArray(strings)) {
              for(const item of strings) {
                if(item && typeof item.key === 'string' && typeof item.value === 'string') {
                  cache.set(`str:${code}:${item.key}`, item.value);
                }
              }
            }
          }
        }
        return result;
      }).finally(() => inFlight.delete(key));
      inFlight.set(key, promise);
      return promise;
    },
    getStrings(langCode, keys) {
      const code = langCode || getCurrentLangCode();
      const list = Array.isArray(keys) ? [...new Set(keys.filter((key) => typeof key === 'string'))] : [];
      if(!list.length) return list.length === 0 ? [] : undefined;
      const cached = getStringsFromCache(code, list);
      if(cached) return cached;
      const key = `strings:${code}:${list.slice().sort().join(',')}`;
      const pending = inFlight.get(key);
      if(pending) return pending;
      const promise = trackedAsync(tracker, async() => {
        const result = await safeAwaitCall(manager(), 'getStrings', [code, list]);
        if(Array.isArray(result)) {
          for(const item of result) {
            if(item && typeof item.key === 'string' && typeof item.value === 'string') {
              cache.set(`str:${code}:${item.key}`, item.value);
            }
          }
        }
        return result;
      }).finally(() => inFlight.delete(key));
      inFlight.set(key, promise);
      return promise;
    },
    getLanguages(langPack) {
      const pack = langPack || langPackName();
      const key = `languages:${pack}`;
      const cached = cache.get(key);
      if(cached !== undefined) return cached;
      const pending = inFlight.get(key);
      if(pending) return pending;
      const promise = trackedAsync(tracker, async() => {
        const result = await safeAwaitCall(manager(), 'getLanguages', [pack]);
        if(result !== undefined) cache.set(key, result);
        return result;
      }).finally(() => inFlight.delete(key));
      inFlight.set(key, promise);
      return promise;
    },
    clearCache() {
      cache.clear();
    },
    getStats() {
      return {...tracker.stats(), cache: cache.stats(), langCode: getCurrentLangCode(), manager: !!manager()};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      cache.clear();
      inFlight.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.themes — theme.core                                                     */
/* -------------------------------------------------------------------------- */

export type ThemeCoreConfig = {cacheLimit: number; cacheTtlMs: number};

export function normalizeThemeCoreConfig(config: Record<string, any> = {}): ThemeCoreConfig {
  return {
    cacheLimit: toInt(config.cacheLimit, 16, 0, 128),
    cacheTtlMs: toInt(config.cacheTtlMs, 10 * 60 * 1000, 0, 24 * 60 * 60 * 1000)
  };
}

export function createThemesDomain(deps: DomainDeps): ThemeCoreService & {dispose(): void} {
  const config = normalizeThemeCoreConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.cacheLimit, config.cacheTtlMs, now);
  const inFlight = createInFlightMap<any>();
  const tracker = makeTracker();

  const manager = () => getManager(deps.getRootScope, 'appThemesManager');

  const getThemeName = (theme: any): string => {
    if(typeof theme === 'string') return theme;
    if(theme && typeof theme === 'object') {
      if(typeof theme.name === 'string' && theme.name) return theme.name;
      if(typeof theme.id === 'string' && theme.id) return theme.id;
    }
    return 'day';
  };

  const getCurrentThemeName = () => {
    const root = getRoot(deps.getRootScope);
    const settings = root && (root.settings || root.appSettings);
    const name = themeNameFromSettings(settings);
    if(name) return name;
    if(typeof document !== 'undefined' && document.documentElement?.classList.contains('night')) return 'night';
    return 'day';
  };

  function themeNameFromSettings(settings: any): string | undefined {
    if(!settings) return undefined;
    const theme = settings.theme;
    if(typeof theme === 'string' && theme) return theme;
    if(Array.isArray(settings.themes)) {
      const found = settings.themes.find((item: any) => item && item.selected);
      if(found) return getThemeName(found);
    }
    return undefined;
  }

  return {
    getThemes(force) {
      const key = 'themes';
      if(force) {
        cache.delete(key);
        inFlight.delete(key);
      }
      const cached = cache.get(key);
      if(cached !== undefined) return cached;
      const pending = inFlight.get(key);
      if(pending) return pending;
      const promise = trackedAsync(tracker, async() => {
        const result = await safeAwaitCall(manager(), 'getThemes', []);
        if(result !== undefined) cache.set(key, result);
        return result;
      }).finally(() => inFlight.delete(key));
      inFlight.set(key, promise);
      return promise;
    },
    getCurrentThemeName,
    isNight() {
      const name = getCurrentThemeName();
      if(name === 'night' || name === 'system') {
        if(name === 'system') {
          return typeof matchMedia === 'function' && !!matchMedia('(prefers-color-scheme: dark)').matches;
        }
        return true;
      }
      if(typeof document !== 'undefined') return !!document.documentElement?.classList.contains('night');
      return false;
    },
    getCachedThemes() {
      const value = cache.peek('themes');
      return Array.isArray(value) ? value : undefined;
    },
    getThemeName,
    getWallPapers(force) {
      const key = 'wallpapers';
      if(force) {
        cache.delete(key);
        inFlight.delete(key);
      }
      const cached = cache.get(key);
      if(cached !== undefined) return cached;
      const pending = inFlight.get(key);
      if(pending) return pending;
      const promise = trackedAsync(tracker, async() => {
        const result = await safeAwaitCall(manager(), 'getWallPapers', []);
        if(result !== undefined) cache.set(key, result);
        return result;
      }).finally(() => inFlight.delete(key));
      inFlight.set(key, promise);
      return promise;
    },
    clearCache() {
      cache.clear();
    },
    getStats() {
      return {...tracker.stats(), cache: cache.stats(), theme: getCurrentThemeName(), manager: !!manager()};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      cache.clear();
      inFlight.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.storage-indexeddb — storage.indexeddb                                   */
/* -------------------------------------------------------------------------- */

export type StorageIndexedDBConfig = {dbName: string; storeName: string; maxEntries: number};

export function normalizeStorageIndexedDBConfig(config: Record<string, any> = {}): StorageIndexedDBConfig {
  return {
    dbName: typeof config.dbName === 'string' && config.dbName ? config.dbName : 'tweb-plugin-kv',
    storeName: typeof config.storeName === 'string' && config.storeName ? config.storeName : 'kv',
    maxEntries: toInt(config.maxEntries, 500, 0, 5000)
  };
}

export function createStorageIndexedDBDomain(deps: DomainDeps): StorageIndexedDBService & {dispose(): void} {
  const config = normalizeStorageIndexedDBConfig(deps.config);
  const now = deps.now ?? Date.now;
  const memory = new Map<string, {value: any; expiresAt: number}>();
  const tracker = makeTracker();
  let db: IDBDatabase | undefined;
  let dbPromise: Promise<IDBDatabase | undefined> | undefined;
  let backend: 'indexeddb' | 'memory' = 'memory';

  const hasIndexedDB = () => typeof indexedDB !== 'undefined' && indexedDB !== null && typeof indexedDB.open === 'function';

  const open = () => {
    if(db) return Promise.resolve(db);
    if(dbPromise) return dbPromise;
    if(!hasIndexedDB()) return Promise.resolve(undefined);
    dbPromise = new Promise<IDBDatabase | undefined>((resolve) => {
      try {
        const request = indexedDB.open(config.dbName, 1);
        request.onupgradeneeded = () => {
          const database = request.result;
          if(!database.objectStoreNames.contains(config.storeName)) database.createObjectStore(config.storeName);
        };
        request.onsuccess = () => {
          db = request.result;
          backend = 'indexeddb';
          resolve(db);
        };
        request.onerror = () => {
          tracker.fail(request.error);
          resolve(undefined);
        };
        request.onblocked = () => resolve(undefined);
      } catch(error) {
        tracker.fail(error);
        resolve(undefined);
      }
    });
    return dbPromise;
  };

  const idbOp = async<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> => {
    const database = await open();
    if(!database) return undefined;
    try {
      return await new Promise<T | undefined>((resolve) => {
        const tx = database.transaction(config.storeName, mode);
        const request = fn(tx.objectStore(config.storeName));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => {
          tracker.fail(request.error);
          resolve(undefined);
        };
      });
    } catch(error) {
      tracker.fail(error);
      return undefined;
    }
  };

  const isExpired = (entry: any) => !!entry && typeof entry.expiresAt === 'number' && entry.expiresAt <= now();
  const pruneMemory = () => {
    for(const [key, entry] of memory) {
      if(isExpired(entry)) memory.delete(key);
    }
    while(config.maxEntries > 0 && memory.size > config.maxEntries) {
      const first = memory.keys().next();
      if(first.done) break;
      memory.delete(first.value);
    }
  };

  return {
    async get(key) {
      const k = String(key);
      const entry = memory.get(k);
      if(entry) {
        if(isExpired(entry)) {
          memory.delete(k);
        } else {
          tracker.track(() => k, k);
          return entry.value;
        }
      }
      if(backend === 'indexeddb' || hasIndexedDB()) {
        const stored = await idbOp('readonly', (store) => store.get(k));
        if(stored) {
          if(isExpired(stored)) {
            await idbOp('readwrite', (store) => store.delete(k));
            return undefined;
          }
          tracker.track(() => k, k);
          return stored.value;
        }
      }
      tracker.track(() => k, k);
      return undefined;
    },
    async set(key, value, ttlMs) {
      const k = String(key);
      const entry = {value, expiresAt: typeof ttlMs === 'number' && ttlMs > 0 ? now() + ttlMs : undefined};
      memory.set(k, entry);
      pruneMemory();
      if(hasIndexedDB()) {
        await open();
        const result = await idbOp('readwrite', (store) => store.put(entry, k));
        if(result !== undefined) backend = 'indexeddb';
      }
      tracker.track(() => true, true);
      return true;
    },
    async delete(key) {
      const k = String(key);
      memory.delete(k);
      if(hasIndexedDB()) await idbOp('readwrite', (store) => store.delete(k));
      tracker.track(() => true, true);
      return true;
    },
    async keys() {
      const result = new Set<string>(memory.keys());
      if(hasIndexedDB()) {
        const dbKeys = await idbOp('readonly', (store) => store.getAllKeys());
        if(Array.isArray(dbKeys)) for(const key of dbKeys) result.add(String(key));
      }
      tracker.track(() => result.size, 0);
      return [...result];
    },
    async clear() {
      memory.clear();
      if(hasIndexedDB()) await idbOp('readwrite', (store) => store.clear());
      tracker.track(() => true, true);
      return true;
    },
    getBackend() {
      return backend;
    },
    getStats() {
      return {...tracker.stats(), backend, memoryEntries: memory.size, hasIndexedDB: hasIndexedDB()};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      memory.clear();
      try { db?.close(); } catch {}
      db = undefined;
      dbPromise = undefined;
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.storage-cache — storage.cache                                           */
/* -------------------------------------------------------------------------- */

export type StorageCacheConfig = {cacheName: string; maxEntries: number; defaultTtlMs: number};

export function normalizeStorageCacheConfig(config: Record<string, any> = {}): StorageCacheConfig {
  return {
    cacheName: typeof config.cacheName === 'string' && config.cacheName ? config.cacheName : 'tweb-plugin-cache',
    maxEntries: toInt(config.maxEntries, 128, 0, 2048),
    defaultTtlMs: toInt(config.defaultTtlMs, 5 * 60 * 1000, 0, 24 * 60 * 60 * 1000)
  };
}

export function createStorageCacheDomain(deps: DomainDeps): StorageCacheService & {dispose(): void} {
  const config = normalizeStorageCacheConfig(deps.config);
  const now = deps.now ?? Date.now;
  const memory = new Map<string, {value: any; expiresAt: number}>();
  const tracker = makeTracker();
  let cachePromise: Promise<Cache | undefined> | undefined;

  const hasCacheStorage = () => typeof caches !== 'undefined' && !!caches && typeof caches.open === 'function';
  const openCache = () => {
    if(!hasCacheStorage()) return Promise.resolve(undefined);
    cachePromise ??= caches.open(config.cacheName).catch((error): undefined => {
      tracker.fail(error);
      return undefined;
    });
    return cachePromise;
  };
  const isExpired = (entry: any) => !!entry && entry.expiresAt <= now();
  const prune = () => {
    for(const [key, entry] of memory) if(isExpired(entry)) memory.delete(key);
    while(config.maxEntries > 0 && memory.size > config.maxEntries) {
      const first = memory.keys().next();
      if(first.done) break;
      memory.delete(first.value);
    }
  };

  return {
    async put(key, value, ttlMs) {
      const k = String(key);
      const ttl = ttlMs === undefined ? config.defaultTtlMs : ttlMs;
      const entry = {value, expiresAt: ttl > 0 ? now() + ttl : Number.POSITIVE_INFINITY};
      memory.set(k, entry);
      prune();
      if(hasCacheStorage()) {
        try {
          const cache = await openCache();
          if(cache) {
            const payload = JSON.stringify({value, expiresAt: entry.expiresAt});
            await cache.put(new Request(`https://tweb.plugin.cache/${encodeURIComponent(k)}`), new Response(payload, {headers: {'content-type': 'application/json'}}));
          }
        } catch(error) {
          tracker.fail(error);
        }
      }
      tracker.track(() => true, true);
      return true;
    },
    async match(key) {
      const k = String(key);
      const entry = memory.get(k);
      if(entry) {
        if(!isExpired(entry)) {
          tracker.track(() => k, k);
          return entry.value;
        }
        memory.delete(k);
      }
      if(hasCacheStorage()) {
        try {
          const cache = await openCache();
          if(cache) {
            const response = await cache.match(new Request(`https://tweb.plugin.cache/${encodeURIComponent(k)}`));
            if(response) {
              const parsed = JSON.parse(await response.text());
              if(parsed && !isExpired(parsed)) {
                memory.set(k, parsed);
                tracker.track(() => k, k);
                return parsed.value;
              }
              await cache.delete(new Request(`https://tweb.plugin.cache/${encodeURIComponent(k)}`));
            }
          }
        } catch(error) {
          tracker.fail(error);
        }
      }
      tracker.track<undefined>(() => undefined, undefined);
      return undefined;
    },
    async delete(key) {
      const k = String(key);
      memory.delete(k);
      if(hasCacheStorage()) {
        try {
          const cache = await openCache();
          if(cache) await cache.delete(new Request(`https://tweb.plugin.cache/${encodeURIComponent(k)}`));
        } catch(error) {
          tracker.fail(error);
        }
      }
      tracker.track(() => true, true);
      return true;
    },
    async keys() {
      const keys = new Set<string>();
      for(const [key, entry] of memory) {
        if(isExpired(entry)) memory.delete(key);
        else keys.add(key);
      }
      if(hasCacheStorage()) {
        try {
          const cache = await openCache();
          if(cache) {
            for(const request of await cache.keys()) {
              const match = /\/cache\/(.+)$/.exec(request.url);
              if(match) keys.add(decodeURIComponent(match[1]));
            }
          }
        } catch(error) {
          tracker.fail(error);
        }
      }
      tracker.track(() => keys.size, 0);
      return [...keys];
    },
    async clear() {
      memory.clear();
      if(hasCacheStorage()) {
        try {
          const cache = await openCache();
          if(cache) for(const request of await cache.keys()) await cache.delete(request);
        } catch(error) {
          tracker.fail(error);
        }
      }
      tracker.track(() => true, true);
      return true;
    },
    getStats() {
      return {...tracker.stats(), memoryEntries: memory.size, hasCacheStorage: hasCacheStorage()};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      memory.clear();
      cachePromise = undefined;
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.storage-runtime — storage.runtime                                       */
/* -------------------------------------------------------------------------- */

export type StorageRuntimeConfig = {prefix: string; maxBytes: number; maxKeys: number};

export function normalizeStorageRuntimeConfig(config: Record<string, any> = {}): StorageRuntimeConfig {
  return {
    prefix: typeof config.prefix === 'string' && config.prefix ? config.prefix : 'tweb.runtime.',
    maxBytes: toInt(config.maxBytes, 256 * 1024, 1024, 5 * 1024 * 1024),
    maxKeys: toInt(config.maxKeys, 256, 1, 5000)
  };
}

export function createStorageRuntimeDomain(deps: DomainDeps): StorageRuntimeService & {dispose(): void} {
  const config = normalizeStorageRuntimeConfig(deps.config);
  const storageApi = getLocalStorageApi(deps.storage);
  const tracker = makeTracker();
  let cache: Record<string, any> | undefined;
  let lastError: string | undefined;

  const load = () => {
    if(cache) return cache;
    const raw = storageApi.getJSON(config.prefix + 'state', {});
    cache = raw && typeof raw === 'object' && !Array.isArray(raw) ? {...raw} : {};
    return cache;
  };
  const save = () => {
    const data = load();
    const bytes = JSON.stringify(data).length;
    if(bytes > config.maxBytes) {
      lastError = 'quota-exceeded';
      return false;
    }
    return storageApi.setJSON(config.prefix + 'state', data);
  };
  const validateKey = (key: any) => typeof key === 'string' && key.length > 0 && key.length <= 128;

  return {
    get(key, fallback) {
      return tracker.track(() => {
        if(!validateKey(key)) return fallback as any;
        const data = load();
        return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : fallback;
      }, fallback);
    },
    set(key, value) {
      return tracker.track(() => {
        if(!validateKey(key)) return false;
        const data = load();
        if(!Object.prototype.hasOwnProperty.call(data, key) && Object.keys(data).length >= config.maxKeys) {
          lastError = 'max-keys';
          return false;
        }
        const previous = data[key];
        data[key] = value;
        try {
          if(JSON.stringify(data).length > config.maxBytes) {
            if(previous === undefined) delete data[key];
            else data[key] = previous;
            lastError = 'quota-exceeded';
            return false;
          }
        } catch(error) {
          tracker.fail(error);
          if(previous === undefined) delete data[key];
          else data[key] = previous;
          return false;
        }
        return save();
      }, false);
    },
    remove(key) {
      return tracker.track(() => {
        if(!validateKey(key)) return false;
        const data = load();
        if(!Object.prototype.hasOwnProperty.call(data, key)) return false;
        delete data[key];
        save();
        return true;
      }, false);
    },
    keys() {
      return tracker.track(() => Object.keys(load()), []);
    },
    clear() {
      return tracker.track(() => {
        cache = {};
        return storageApi.setJSON(config.prefix + 'state', {});
      }, false);
    },
    exportState() {
      return tracker.track(() => ({...load()}), {});
    },
    importState(state) {
      return tracker.track(() => {
        if(!state || typeof state !== 'object' || Array.isArray(state)) return 0;
        cache = {...state};
        if(!save()) return 0;
        return Object.keys(cache).length;
      }, 0);
    },
    getStats() {
      const data = load();
      return {...tracker.stats(), keys: Object.keys(data).length, bytes: tracker.track(() => JSON.stringify(data).length, 0), lastError};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      cache = undefined;
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.worker-port — worker.port                                               */
/* -------------------------------------------------------------------------- */

export type WorkerPortConfig = {requestTimeoutMs: number; maxPending: number};

export function normalizeWorkerPortConfig(config: Record<string, any> = {}): WorkerPortConfig {
  return {
    requestTimeoutMs: toInt(config.requestTimeoutMs, 10_000, 100, 120_000),
    maxPending: toInt(config.maxPending, 64, 1, 512)
  };
}

type PortEndpoint = {
  postMessage(message: any): void;
  addEventListener?(type: string, listener: (event: any) => void): void;
  removeEventListener?(type: string, listener: (event: any) => void): void;
  start?(): void;
};

export function createWorkerPortDomain(deps: DomainDeps): WorkerPortService & {dispose(): void} {
  const config = normalizeWorkerPortConfig(deps.config);
  const tracker = makeTracker();
  const endpoints = new Map<string, {endpoint: PortEndpoint; listener: (event: any) => void}>();
  const handlers = new Map<string, (params: any) => any>();
  const pending = new Map<number, {resolve: (value: any) => void; reject: (error: Error) => void; timer: any; method: string; target?: string}>();
  let nextId = 1;
  let requests = 0;
  let responses = 0;
  let timeouts = 0;
  let errors = 0;
  let lastError: string | undefined;

  const onMessage = (data: any, targetName?: string) => {
    if(!data || typeof data !== 'object') return;
    const message = data.data ?? data;
    if(!message || typeof message !== 'object') return;
    if('id' in message && ('result' in message || 'error' in message)) {
      const entry = pending.get(message.id);
      if(!entry) return;
      pending.delete(message.id);
      clearTimeout(entry.timer);
      responses++;
      if(message.error) {
        errors++;
        lastError = String(message.error?.message || message.error);
        entry.reject(new Error(lastError));
      } else {
        entry.resolve(message.result);
      }
      return;
    }
    if(typeof message.method === 'string' && 'id' in message) {
      const handler = handlers.get(message.method);
      if(!handler) {
        const error = {id: message.id, error: {message: `no handler for ${message.method}`}};
        for(const item of endpoints.values()) {
          try { item.endpoint.postMessage(error); } catch {}
        }
        return;
      }
      Promise.resolve()
      .then(() => handler(message.params))
      .then((result) => {
        const payload = {id: message.id, result};
        const target = targetName && endpoints.has(targetName) ? targetName : [...endpoints.keys()][0];
        if(target) endpoints.get(target)?.endpoint.postMessage(payload);
      }, (error) => {
        errors++;
        lastError = errorMessage(error);
        const payload = {id: message.id, error: {message: lastError}};
        const target = targetName && endpoints.has(targetName) ? targetName : [...endpoints.keys()][0];
        if(target) endpoints.get(target)?.endpoint.postMessage(payload);
      });
    }
  };

  return {
    connect(endpoint, name = 'main') {
      return tracker.track(() => {
        if(!endpoint || typeof endpoint.postMessage !== 'function') return false;
        if(endpoints.has(name)) this.disconnect(name);
        const listener = (event: any) => onMessage(event, name);
        try {
          if(typeof endpoint.addEventListener === 'function') endpoint.addEventListener('message', listener);
          else if('onmessage' in endpoint) endpoint.onmessage = listener;
          endpoint.start?.();
        } catch(error) {
          tracker.fail(error);
          return false;
        }
        endpoints.set(name, {endpoint, listener});
        return true;
      }, false);
    },
    disconnect(name = 'main') {
      return tracker.track(() => {
        const entry = endpoints.get(name);
        if(!entry) return false;
        try {
          entry.endpoint.removeEventListener?.('message', entry.listener);
        } catch {}
        endpoints.delete(name);
        return true;
      }, false);
    },
    request(method, params, options = {}) {
      requests++;
      return new Promise((resolve, reject) => {
        const target = options.target && endpoints.has(options.target) ? options.target : [...endpoints.keys()][0];
        if(!target) {
          errors++;
          lastError = 'no-endpoint';
          reject(new Error('worker.port: no connected endpoint'));
          return;
        }
        if(pending.size >= config.maxPending) {
          errors++;
          lastError = 'too-many-pending';
          reject(new Error('worker.port: too many pending requests'));
          return;
        }
        const id = nextId++;
        const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : config.requestTimeoutMs;
        const timer = setTimeout(() => {
          if(!pending.has(id)) return;
          pending.delete(id);
          timeouts++;
          lastError = 'timeout';
          reject(new Error(`worker.port: request "${method}" timed out`));
        }, timeoutMs);
        pending.set(id, {resolve, reject, timer, method, target});
        try {
          endpoints.get(target)!.endpoint.postMessage({id, method, params});
        } catch(error) {
          pending.delete(id);
          clearTimeout(timer);
          errors++;
          lastError = errorMessage(error);
          reject(error instanceof Error ? error : new Error(lastError));
        }
      });
    },
    emit(method, params, target) {
      return tracker.track(() => {
        const name = target && endpoints.has(target) ? target : [...endpoints.keys()][0];
        if(!name) return false;
        endpoints.get(name)!.endpoint.postMessage({method, params});
        return true;
      }, false);
    },
    registerHandler(method, handler) {
      if(typeof method !== 'string' || !method || typeof handler !== 'function') return () => {};
      handlers.set(method, handler);
      return () => {
        if(handlers.get(method) === handler) handlers.delete(method);
      };
    },
    getConnected() {
      return [...endpoints.keys()];
    },
    getStats() {
      return {...tracker.stats(), connected: [...endpoints.keys()], pending: pending.size, handlers: handlers.size, requests, responses, timeouts, errors, lastError};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      for(const name of [...endpoints.keys()]) this.disconnect(name);
      for(const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('worker.port: disposed'));
      }
      pending.clear();
      handlers.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.telemetry — telemetry.log                                               */
/* -------------------------------------------------------------------------- */

export type TelemetryConfig = {maxEntries: number; minLevel: string};

const LOG_LEVELS: Record<string, number> = {debug: 10, info: 20, warn: 30, error: 40};

export function normalizeTelemetryConfig(config: Record<string, any> = {}): TelemetryConfig {
  const minLevel = typeof config.minLevel === 'string' && LOG_LEVELS[config.minLevel] ? config.minLevel : 'debug';
  return {
    maxEntries: toInt(config.maxEntries, 300, 10, 5000),
    minLevel
  };
}

export function createTelemetryDomain(deps: DomainDeps): TelemetryService & {dispose(): void} {
  const config = normalizeTelemetryConfig(deps.config);
  const now = deps.now ?? Date.now;
  const entries: any[] = [];
  const counters: Record<string, number> = {};
  const timings: Record<string, {count: number; totalMs: number; maxMs: number}> = {};
  const listeners = new Set<(entry: any) => void>();
  const tracker = makeTracker();
  let dropped = 0;

  const push = (level: string, message: string, data?: Record<string, any>) => {
    if((LOG_LEVELS[level] ?? 20) < (LOG_LEVELS[config.minLevel] ?? 10)) return;
    const entry = {at: now(), level, message: String(message), data: data ? {...data} : undefined};
    entries.push(entry);
    if(entries.length > config.maxEntries) {
      entries.splice(0, entries.length - config.maxEntries);
      dropped++;
    }
    for(const listener of listeners) {
      try { listener(entry); } catch {}
    }
  };

  return {
    log(level, message, data) {
      push(String(level || 'info'), String(message ?? ''), data);
    },
    debug(message, data) { push('debug', String(message ?? ''), data); },
    info(message, data) { push('info', String(message ?? ''), data); },
    warn(message, data) { push('warn', String(message ?? ''), data); },
    error(message, data) { push('error', String(message ?? ''), data); },
    getEntries(limit = config.maxEntries, level) {
      let list = entries;
      if(level) list = list.filter((entry) => entry.level === level);
      const count = Math.max(0, Math.min(list.length, Math.floor(limit)));
      return list.slice(list.length - count).map((entry) => ({...entry, data: entry.data ? {...entry.data} : undefined}));
    },
    clear() {
      entries.length = 0;
      counters && Object.keys(counters).forEach((key) => delete counters[key]);
      Object.keys(timings).forEach((key) => delete timings[key]);
    },
    inc(name, delta = 1) {
      return tracker.track(() => {
        const key = String(name);
        counters[key] = (counters[key] ?? 0) + (Number(delta) || 0);
        return counters[key];
      }, 0);
    },
    time(name) {
      const key = String(name);
      const start = now();
      return (extra?: Record<string, any>) => {
        const duration = Math.max(0, now() - start);
        const stats = timings[key] ??= {count: 0, totalMs: 0, maxMs: 0};
        stats.count++;
        stats.totalMs += duration;
        stats.maxMs = Math.max(stats.maxMs, duration);
        if(extra) push('info', `timing:${key}`, {...extra, durationMs: duration});
        return duration;
      };
    },
    getMetrics() {
      return {
        counters: {...counters},
        timings: Object.fromEntries(Object.entries(timings).map(([key, stats]) => [key, {...stats, avgMs: stats.count ? stats.totalMs / stats.count : 0}]))
      };
    },
    subscribe(listener) {
      if(typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getStats() {
      return {...tracker.stats(), entries: entries.length, dropped, counters: Object.keys(counters).length, timings: Object.keys(timings).length, listeners: listeners.size};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      listeners.clear();
      entries.length = 0;
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.stories-viewer — stories.viewer                                         */
/* -------------------------------------------------------------------------- */

export type StoriesViewerConfig = {defaultVolume: number; defaultSpeed: number; historyLimit: number; storageKey: string};

export function normalizeStoriesViewerConfig(config: Record<string, any> = {}): StoriesViewerConfig {
  return {
    defaultVolume: toInt(config.defaultVolume, 100, 0, 100),
    defaultSpeed: toInt(config.defaultSpeed, 100, 25, 300),
    historyLimit: toInt(config.historyLimit, 30, 1, 200),
    storageKey: typeof config.storageKey === 'string' && config.storageKey ? config.storageKey : 'tweb.domain.storiesViewer'
  };
}

export function createStoriesViewerDomain(deps: DomainDeps): StoriesViewerService & {dispose(): void} {
  const config = normalizeStoriesViewerConfig(deps.config);
  const storageApi = getLocalStorageApi(deps.storage);
  const tracker = makeTracker();
  const persisted = storageApi.getJSON(config.storageKey, {}) || {};
  let volume = toInt(persisted.volume, config.defaultVolume, 0, 100);
  let speed = toInt(persisted.speed, config.defaultSpeed, 25, 300);
  let state: Record<string, any> = {
    open: false,
    peerId: undefined,
    storyIds: [],
    index: 0,
    paused: false,
    volume,
    speed,
    openedAt: undefined
  };
  let history: any[] = Array.isArray(persisted.history) ? persisted.history.slice(0, config.historyLimit) : [];

  const persist = () => {
    storageApi.setJSON(config.storageKey, {volume, speed, history: history.slice(0, config.historyLimit)});
  };
  const current = () => state.open ? state.storyIds[state.index] : undefined;
  const snapshot = (): Record<string, any> => ({...state, storyIds: [...state.storyIds], currentId: current(), volume, speed});
  const emit = (event: string, payload?: any) => safeEmit(deps.emit, event, payload);

  return {
    open(peerId, storyIds, initialIndex = 0, options = {}) {
      return tracker.track(() => {
        const ids = Array.isArray(storyIds) ? [...new Set(storyIds)] : [];
        const index = ids.length ? Math.max(0, Math.min(ids.length - 1, Math.floor(Number(initialIndex) || 0))) : 0;
        if(options.volume !== undefined) volume = toInt(options.volume, volume, 0, 100);
        if(options.speed !== undefined) speed = toInt(options.speed, speed, 25, 300);
        state = {
          open: ids.length > 0,
          peerId,
          storyIds: ids,
          index,
          paused: false,
          volume,
          speed,
          openedAt: Date.now()
        };
        if(ids.length) {
          history = [{peerId, storyIds: ids, index, at: state.openedAt}, ...history].slice(0, config.historyLimit);
          persist();
        }
        emit('session/stories-viewer-open', {peerId, count: ids.length, index});
        return snapshot();
      }, snapshot());
    },
    getState() {
      return snapshot();
    },
    next() {
      return tracker.track(() => {
        if(!state.open) return snapshot();
        if(state.index < state.storyIds.length - 1) {
          state.index++;
        } else {
          state.paused = true;
        }
        emit('session/stories-viewer-next', {index: state.index});
        return snapshot();
      }, snapshot());
    },
    prev() {
      return tracker.track(() => {
        if(!state.open) return snapshot();
        if(state.index > 0) state.index--;
        emit('session/stories-viewer-prev', {index: state.index});
        return snapshot();
      }, snapshot());
    },
    setIndex(index) {
      return tracker.track(() => {
        if(!state.open) return snapshot();
        const nextIndex = Math.floor(Number(index) || 0);
        if(nextIndex >= 0 && nextIndex < state.storyIds.length) state.index = nextIndex;
        return snapshot();
      }, snapshot());
    },
    setPaused(paused) {
      return tracker.track(() => {
        state.paused = !!paused;
        return snapshot();
      }, snapshot());
    },
    setVolume(value) {
      volume = tracker.track(() => toInt(value, volume, 0, 100), volume);
      state.volume = volume;
      persist();
      return volume;
    },
    setSpeed(value) {
      speed = tracker.track(() => toInt(value, speed, 25, 300), speed);
      state.speed = speed;
      persist();
      return speed;
    },
    finish() {
      return tracker.track(() => {
        const finished = snapshot();
        state = {open: false, peerId: undefined, storyIds: [], index: 0, paused: false, volume, speed, openedAt: undefined};
        emit('session/stories-viewer-finish', {peerId: finished.peerId, currentId: finished.currentId});
        return snapshot();
      }, snapshot());
    },
    getHistory(limit = config.historyLimit) {
      return history.slice(0, Math.max(0, Math.min(history.length, Math.floor(limit)))).map((entry) => ({...entry, storyIds: [...entry.storyIds]}));
    },
    getStats() {
      return {...tracker.stats(), open: state.open, count: state.storyIds.length, index: state.index, history: history.length};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      persist();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.stories-albums — stories.albums                                         */
/* -------------------------------------------------------------------------- */

export type StoriesAlbumsConfig = {maxAlbums: number; maxStoriesPerAlbum: number; storageKey: string};

export function normalizeStoriesAlbumsConfig(config: Record<string, any> = {}): StoriesAlbumsConfig {
  return {
    maxAlbums: toInt(config.maxAlbums, 100, 1, 500),
    maxStoriesPerAlbum: toInt(config.maxStoriesPerAlbum, 200, 1, 1000),
    storageKey: typeof config.storageKey === 'string' && config.storageKey ? config.storageKey : 'tweb.domain.storiesAlbums'
  };
}

export function createStoriesAlbumsDomain(deps: DomainDeps): StoriesAlbumsService & {dispose(): void} {
  const config = normalizeStoriesAlbumsConfig(deps.config);
  const storageApi = getLocalStorageApi(deps.storage);
  const tracker = makeTracker();
  let store: Record<string, any[]> = {};
  let loaded = false;

  const load = () => {
    if(loaded) return;
    loaded = true;
    const raw = storageApi.getJSON(config.storageKey, {});
    if(raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for(const [peer, albums] of Object.entries(raw)) {
        if(Array.isArray(albums)) store[peer] = albums.filter((album) => album && typeof album === 'object').slice(0, config.maxAlbums);
      }
    }
  };
  const save = () => storageApi.setJSON(config.storageKey, store);
  const key = (peerId: any) => String(peerId);
  const sortStories = (ids: any[], cacheType = StoriesCacheType.Stories) => {
    const result: any[] = [];
    const type = cacheType === 'pinnedStories' ? StoriesCacheType.Pinned : cacheType === 'archiveStories' ? StoriesCacheType.Archive : StoriesCacheType.Stories;
    for(const id of ids) {
      if(id === undefined || id === null) continue;
      insertStory(result, {id} as any, true, type);
    }
    return result;
  };

  return {
    listAlbums(peerId) {
      load();
      const albums = store[key(peerId)] ?? [];
      return albums.map((album) => ({...album, storyIds: Array.isArray(album.storyIds) ? [...album.storyIds] : []}));
    },
    upsertAlbum(peerId, album) {
      return tracker.track(() => {
        load();
        const peer = key(peerId);
        if(!album || album.album_id === undefined) return undefined;
        const list = store[peer] ??= [];
        const index = list.findIndex((item) => item.album_id === album.album_id);
        const next = {
          album_id: album.album_id,
          title: typeof album.title === 'string' ? album.title : '',
          storyIds: Array.isArray(album.storyIds) ? [...new Set(album.storyIds)].slice(0, config.maxStoriesPerAlbum) : []
        };
        if(index === -1) {
          if(list.length >= config.maxAlbums) return undefined;
          list.push(next);
        } else {
          list[index] = next;
        }
        save();
        safeEmit(deps.emit, 'session/stories-album', {peerId, albumId: next.album_id});
        return {...next, storyIds: [...next.storyIds]};
      }, undefined);
    },
    removeAlbum(peerId, albumId) {
      return tracker.track(() => {
        load();
        const peer = key(peerId);
        const list = store[peer] ?? [];
        const index = list.findIndex((item) => item.album_id === albumId);
        if(index === -1) return false;
        list.splice(index, 1);
        save();
        return true;
      }, false);
    },
    addStory(peerId, albumId, storyId) {
      return tracker.track(() => {
        load();
        const list = store[key(peerId)] ?? [];
        const album = list.find((item) => item.album_id === albumId);
        if(!album || storyId === undefined || storyId === null) return false;
        album.storyIds = Array.isArray(album.storyIds) ? album.storyIds : [];
        if(album.storyIds.some((id: any) => String(id) === String(storyId))) return true;
        if(album.storyIds.length >= config.maxStoriesPerAlbum) return false;
        album.storyIds = sortStories([...album.storyIds, storyId]);
        save();
        return true;
      }, false);
    },
    removeStory(peerId, albumId, storyId) {
      return tracker.track(() => {
        load();
        const album = (store[key(peerId)] ?? []).find((item) => item.album_id === albumId);
        if(!album || !Array.isArray(album.storyIds)) return false;
        const before = album.storyIds.length;
        album.storyIds = album.storyIds.filter((id: any) => String(id) !== String(storyId));
        if(album.storyIds.length === before) return false;
        save();
        return true;
      }, false);
    },
    reorderStories(peerId, albumId, ids) {
      return tracker.track(() => {
        load();
        const album = (store[key(peerId)] ?? []).find((item) => item.album_id === albumId);
        if(!album) return [];
        const unique = [...new Set(Array.isArray(ids) ? ids : [])].slice(0, config.maxStoriesPerAlbum);
        album.storyIds = unique;
        save();
        return [...unique];
      }, []);
    },
    sortStories,
    getStats() {
      load();
      const albums = Object.values(store).reduce((sum, list) => sum + list.length, 0);
      const stories = Object.values(store).reduce((sum, list) => sum + list.reduce((count, album) => count + (album.storyIds?.length ?? 0), 0), 0);
      return {...tracker.stats(), peers: Object.keys(store).length, albums, stories};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      save();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.stories-stealth — stories.stealth                                       */
/* -------------------------------------------------------------------------- */

export type StoriesStealthConfig = {defaultCooldownMs: number; maxHistory: number; storageKey: string};

export function normalizeStoriesStealthConfig(config: Record<string, any> = {}): StoriesStealthConfig {
  return {
    defaultCooldownMs: toInt(config.defaultCooldownMs, 30 * 60 * 1000, 0, 24 * 60 * 60 * 1000),
    maxHistory: toInt(config.maxHistory, 20, 1, 100),
    storageKey: typeof config.storageKey === 'string' && config.storageKey ? config.storageKey : 'tweb.domain.storiesStealth'
  };
}

export function createStoriesStealthDomain(deps: DomainDeps): StoriesStealthService & {dispose(): void} {
  const config = normalizeStoriesStealthConfig(deps.config);
  const now = deps.now ?? Date.now;
  const storageApi = getLocalStorageApi(deps.storage);
  const tracker = makeTracker();
  const persisted = storageApi.getJSON(config.storageKey, {}) || {};
  let expiresAt = typeof persisted.expiresAt === 'number' ? persisted.expiresAt : 0;
  let history: any[] = Array.isArray(persisted.history) ? persisted.history.slice(0, config.maxHistory) : [];

  const save = () => storageApi.setJSON(config.storageKey, {expiresAt, history: history.slice(0, config.maxHistory)});
  const isActive = (nowMs = now()) => expiresAt > nowMs;

  return {
    enableCooldown(durationMs) {
      return tracker.track(() => {
        const duration = toInt(durationMs, config.defaultCooldownMs, 0, 24 * 60 * 60 * 1000);
        const start = now();
        expiresAt = start + duration;
        history = [{at: start, durationMs: duration, expiresAt}, ...history].slice(0, config.maxHistory);
        save();
        safeEmit(deps.emit, 'session/stories-stealth', {expiresAt, durationMs: duration});
        return this.getState(start);
      }, this.getState());
    },
    disable() {
      tracker.track(() => {
        expiresAt = 0;
        save();
      }, undefined);
    },
    isActive,
    getState(nowMs = now()) {
      const active = isActive(nowMs);
      return {active, expiresAt, remainingMs: active ? Math.max(0, expiresAt - nowMs) : 0};
    },
    getHistory(limit = config.maxHistory) {
      return history.slice(0, Math.max(0, Math.min(history.length, Math.floor(limit)))).map((entry) => ({...entry}));
    },
    getStats() {
      return {...tracker.stats(), active: isActive(), history: history.length};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      save();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.group-calls — group.calls                                               */
/* -------------------------------------------------------------------------- */

export type GroupCallsConfig = {cacheLimit: number; cacheTtlMs: number};

export function normalizeGroupCallsConfig(config: Record<string, any> = {}): GroupCallsConfig {
  return {
    cacheLimit: toInt(config.cacheLimit, 64, 0, 512),
    cacheTtlMs: toInt(config.cacheTtlMs, 30 * 1000, 0, 10 * 60 * 1000)
  };
}

export function createGroupCallsDomain(deps: DomainDeps): GroupCallsService & {dispose(): void} {
  const config = normalizeGroupCallsConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.cacheLimit, config.cacheTtlMs, now);
  const inFlight = createInFlightMap<any>();
  const tracker = makeTracker();
  const participants = new Map<string, any[]>();
  const manager = () => getManager(deps.getRootScope, 'appGroupCallsManager');

  const cached = <T>(key: string, force: boolean, task: () => Promise<T>): Promise<T | undefined> => {
    if(force) {
      cache.delete(key);
      inFlight.delete(key);
    }
    const hit = cache.get(key);
    if(hit !== undefined) return Promise.resolve(hit);
    const pending = inFlight.get(key);
    if(pending) return pending;
    const promise = trackedAsync(tracker, async() => {
      const result = await task();
      if(result !== undefined && config.cacheTtlMs > 0) cache.set(key, result);
      return result;
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, promise);
    return promise;
  };

  return {
    getGroupCall(id) {
      return tracker.track(() => safeCall(manager(), 'getGroupCall', [id]), undefined);
    },
    getGroupCallFull(id, override) {
      return cached(`full:${id}`, !!override, () => safeAwaitCall(manager(), 'getGroupCallFull', [id, override]));
    },
    getRunningGroupCall(chatId, id) {
      return cached(`running:${chatId}:${id ?? ''}`, false, () => safeAwaitCall(manager(), 'getRunningGroupCall', [chatId, id]));
    },
    getActiveGroupCalls(force) {
      const key = 'active';
      if(force) {
        cache.delete(key);
        inFlight.delete(key);
      }
      const hit = cache.get(key);
      if(hit !== undefined) return Promise.resolve(hit);
      const pending = inFlight.get(key);
      if(pending) return pending;
      const promise = trackedAsync(tracker, async() => {
        const result = await safeAwaitCall(manager(), 'getActiveGroupCalls', []);
        const list = Array.isArray(result) ? result : [];
        if(config.cacheTtlMs > 0) cache.set(key, list);
        return list;
      }).finally(() => inFlight.delete(key));
      inFlight.set(key, promise);
      return promise;
    },
    getCachedParticipants(groupCallId) {
      const key = String(groupCallId);
      if(participants.has(key)) return [...participants.get(key)!];
      const values = tracker.track(() => safeCall(manager(), 'getCachedParticipants', [groupCallId]), []);
      const list = Array.isArray(values) ? [...values] : [];
      if(list.length) participants.set(key, list);
      return list;
    },
    saveParticipant(groupCallId, participant) {
      return tracker.track(() => {
        if(!participant) return false;
        const key = String(groupCallId);
        if(typeof manager()?.saveApiParticipant === 'function') {
          manager().saveApiParticipant(groupCallId, participant);
        }
        const list = participants.get(key) ?? [];
        const index = list.findIndex((item) => item && item.peer === participant.peer && item.source === participant.source);
        if(index === -1) list.push(participant);
        else list[index] = participant;
        participants.set(key, list);
        return true;
      }, false);
    },
    getCallInput(id) {
      return tracker.track(() => safeCall(manager(), 'getGroupCallInput', [id]), undefined);
    },
    clearCache() {
      cache.clear();
      participants.clear();
    },
    getStats() {
      return {...tracker.stats(), cache: cache.stats(), participantGroups: participants.size, manager: !!manager()};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      cache.clear();
      inFlight.clear();
      participants.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.rtmp — call.rtmp                                                        */
/* -------------------------------------------------------------------------- */

export type RtmpConfig = {cacheLimit: number; cacheTtlMs: number};

export function normalizeRtmpConfig(config: Record<string, any> = {}): RtmpConfig {
  return {
    cacheLimit: toInt(config.cacheLimit, 16, 0, 128),
    cacheTtlMs: toInt(config.cacheTtlMs, 60 * 1000, 0, 10 * 60 * 1000)
  };
}

export function createRtmpDomain(deps: DomainDeps): RtmpService & {dispose(): void} {
  const config = normalizeRtmpConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.cacheLimit, config.cacheTtlMs, now);
  const inFlight = createInFlightMap<any>();
  const tracker = makeTracker();
  const manager = () => getManager(deps.getRootScope, 'appGroupCallsManager');
  let recordingStarts = 0;
  let recordingStops = 0;
  let urlFetches = 0;

  const cachedCall = <T>(key: string, task: () => Promise<T>): Promise<T | undefined> => {
    const hit = cache.get(key);
    if(hit !== undefined) return Promise.resolve(hit);
    const pending = inFlight.get(key);
    if(pending) return pending;
    const promise = trackedAsync(tracker, async() => {
      const result = await task();
      if(result !== undefined && config.cacheTtlMs > 0) cache.set(key, result);
      return result;
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, promise);
    return promise;
  };

  return {
    getShareUrl(chat) {
      if(!chat || chat._ !== 'channel') throw new Error('Not a channel');
      return tracker.track(() => {
        if(chat.username || chat.usernames?.length) {
          const username = chat.username || chat.usernames[0];
          return `https://t.me/${username}?livestream`;
        }
        return `https://t.me/c/${chat.id}?livestream`;
      }, '');
    },
    getChunkTime(scale) {
      return tracker.track(() => scaleToChunkTime(scale), 0);
    },
    validateScale(scale) {
      return tracker.track(() => {
        if(!Number.isInteger(scale) || Math.abs(scale) > RTMP_MAX_ABS_SCALE) return false;
        return scaleToChunkTime(scale) > 0;
      }, false);
    },
    fetchStreamData(peerId, revoke = false) {
      urlFetches++;
      const key = `url:${peerId}:${revoke ? 1 : 0}`;
      if(revoke) {
        cache.clear();
        inFlight.clear();
      }
      return cachedCall(key, () => safeAwaitCall(manager(), 'fetchRtmpUrl', [peerId, revoke]));
    },
    getRtmpState(call, overwrite = false) {
      const key = `state:${call?.id ?? JSON.stringify(call ?? null)}:${overwrite ? 1 : 0}`;
      if(overwrite) cache.delete(key);
      return cachedCall(key, () => safeAwaitCall(manager(), 'fetchRtmpState', [call, overwrite]));
    },
    startRecording(call, params) {
      recordingStarts++;
      return trackedAsync(tracker, async() => {
        const result = await safeAwaitCall(manager(), 'startRecording', [call, params]);
        safeEmit(deps.emit, 'session/rtmp-recording-start', {call, params});
        return result ?? {started: true};
      });
    },
    stopRecording(call) {
      recordingStops++;
      return trackedAsync(tracker, async() => {
        const result = await safeAwaitCall(manager(), 'stopRecording', [call]);
        safeEmit(deps.emit, 'session/rtmp-recording-stop', {call});
        return result ?? {stopped: true};
      });
    },
    clearCache() {
      cache.clear();
      inFlight.clear();
    },
    getStats() {
      return {...tracker.stats(), cache: cache.stats(), urlFetches, recordingStarts, recordingStops, manager: !!manager()};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      cache.clear();
      inFlight.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.premium — pay.premium                                                   */
/* -------------------------------------------------------------------------- */

export type PremiumConfig = {cacheTtlMs: number};

export function normalizePremiumConfig(config: Record<string, any> = {}): PremiumConfig {
  return {
    cacheTtlMs: toInt(config.cacheTtlMs, 5 * 60 * 1000, 0, 60 * 60 * 1000)
  };
}

export function createPremiumDomain(deps: DomainDeps): PremiumService & {dispose(): void} {
  const config = normalizePremiumConfig(deps.config);
  const now = deps.now ?? Date.now;
  const tracker = makeTracker();
  const inFlight = createInFlightMap<any>();
  let promo: any;
  let promoAt = 0;
  let giftOptions: any;

  const manager = () => getManager(deps.getRootScope, 'appPaymentsManager');
  const fresh = (at: number) => at > 0 && config.cacheTtlMs > 0 && now() - at < config.cacheTtlMs;

  return {
    getPremiumPromo(force = false) {
      if(force) {
        promo = undefined;
        promoAt = 0;
        inFlight.delete('promo');
      }
      if(promo !== undefined && fresh(promoAt)) return Promise.resolve(promo);
      const pending = inFlight.get('promo');
      if(pending) return pending;
      const promise = trackedAsync(tracker, async() => {
        const result = await safeAwaitCall(manager(), 'getPremiumPromo', [force]);
        if(result !== undefined) {
          promo = result;
          promoAt = now();
        }
        return result;
      }).finally(() => inFlight.delete('promo'));
      inFlight.set('promo', promise);
      return promise;
    },
    getGiftCodeOptions(peerId, force = false) {
      const key = `gift:${peerId ?? 'self'}`;
      if(force) {
        giftOptions = undefined;
        inFlight.delete(key);
      }
      if(giftOptions !== undefined) return Promise.resolve(giftOptions);
      const pending = inFlight.get(key);
      if(pending) return pending;
      const promise = trackedAsync(tracker, async() => {
        const result = await safeAwaitCall(manager(), 'getPremiumGiftCodeOptions', [peerId]);
        if(result !== undefined) giftOptions = result;
        return result;
      }).finally(() => inFlight.delete(key));
      inFlight.set(key, promise);
      return promise;
    },
    isPremium() {
      return tracker.track(() => {
        const root = getRoot(deps.getRootScope);
        if(!root) return false;
        if(typeof root.premium === 'boolean') return root.premium;
        if(typeof root.getPremium === 'function') return !!root.getPremium();
        return !!root.settings?.premium;
      }, false);
    },
    getCachedPromo() {
      return promo !== undefined && fresh(promoAt) ? promo : undefined;
    },
    clearCache() {
      promo = undefined;
      promoAt = 0;
      giftOptions = undefined;
      inFlight.clear();
    },
    getStats() {
      return {...tracker.stats(), promo: promo !== undefined, giftOptions: giftOptions !== undefined, hasPromo: promo !== undefined && fresh(promoAt), manager: !!manager()};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      this.clearCache();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.stars-balance — stars.balance                                           */
/* -------------------------------------------------------------------------- */

export type StarsBalanceConfig = {historyLimit: number; storageKey: string};

export function normalizeStarsBalanceConfig(config: Record<string, any> = {}): StarsBalanceConfig {
  return {
    historyLimit: toInt(config.historyLimit, 50, 1, 500),
    storageKey: typeof config.storageKey === 'string' && config.storageKey ? config.storageKey : 'tweb.domain.starsBalance'
  };
}

export function createStarsBalanceDomain(deps: DomainDeps): StarsBalanceService & {dispose(): void} {
  const config = normalizeStarsBalanceConfig(deps.config);
  const now = deps.now ?? Date.now;
  const storageApi = getLocalStorageApi(deps.storage);
  const tracker = makeTracker();
  const persisted = storageApi.getJSON(config.storageKey, {}) || {};
  let balances: Record<string, number> = {};
  if(persisted.balances && typeof persisted.balances === 'object') {
    for(const [currency, value] of Object.entries(persisted.balances)) {
      const number = Number(value);
      if(Number.isFinite(number) && number >= 0) balances[currency] = number;
    }
  }
  let history: any[] = Array.isArray(persisted.history) ? persisted.history.slice(0, config.historyLimit) : [];

  const save = () => storageApi.setJSON(config.storageKey, {balances, history: history.slice(0, config.historyLimit)});
  const normalizeCurrency = (currency?: string) => typeof currency === 'string' && currency ? currency : 'XTR';

  return {
    getBalance(currency = 'XTR') {
      return balances[normalizeCurrency(currency)] ?? 0;
    },
    getBalances() {
      return {...balances};
    },
    updateBalance(amount, source = 'update') {
      const currency = 'XTR';
      const value = Number(amount);
      if(!Number.isFinite(value)) return balances[currency] ?? 0;
      const next = Math.max(0, value);
      balances[currency] = next;
      history = [{at: now(), type: 'set', amount: next, currency, source}, ...history].slice(0, config.historyLimit);
      save();
      safeEmit(deps.emit, 'session/stars-balance', {currency, amount: next, source});
      return next;
    },
    applyDelta(delta, reason = 'delta', currency) {
      const cur = normalizeCurrency(currency);
      const amount = Number(delta);
      if(!Number.isFinite(amount)) return balances[cur] ?? 0;
      const next = Math.max(0, (balances[cur] ?? 0) + Math.floor(amount));
      balances[cur] = next;
      history = [{at: now(), type: 'delta', delta: Math.floor(amount), amount: next, currency: cur, reason}, ...history].slice(0, config.historyLimit);
      save();
      safeEmit(deps.emit, 'session/stars-balance', {currency: cur, amount: next, reason});
      return next;
    },
    getHistory(limit = config.historyLimit) {
      return history.slice(0, Math.max(0, Math.min(history.length, Math.floor(limit)))).map((entry) => ({...entry}));
    },
    clearHistory() {
      history = [];
      save();
      return true;
    },
    getStats() {
      return {...tracker.stats(), balances: Object.keys(balances).length, history: history.length};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      save();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.profiles — user.profiles                                                */
/* -------------------------------------------------------------------------- */

export type ProfilesConfig = {cacheLimit: number; cacheTtlMs: number};

export function normalizeProfilesConfig(config: Record<string, any> = {}): ProfilesConfig {
  return {
    cacheLimit: toInt(config.cacheLimit, 128, 0, 1024),
    cacheTtlMs: toInt(config.cacheTtlMs, 60 * 1000, 0, 30 * 60 * 1000)
  };
}

export function createProfilesDomain(deps: DomainDeps): ProfilesService & {dispose(): void} {
  const config = normalizeProfilesConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.cacheLimit, config.cacheTtlMs, now);
  const inFlight = createInFlightMap<any>();
  const tracker = makeTracker();
  const manager = () => getManager(deps.getRootScope, 'appProfileManager');
  let dedupHits = 0;

  const load = (kind: 'user' | 'chat', peerId: any, force: boolean, method: string): Promise<any> => {
    const key = `${kind}:${peerId}`;
    if(force) {
      cache.delete(key);
      inFlight.delete(key);
    }
    const hit = cache.get(key);
    if(hit !== undefined) return Promise.resolve(hit);
    const pending = inFlight.get(key);
    if(pending) {
      dedupHits++;
      return pending;
    }
    const promise = trackedAsync(tracker, async() => {
      const args = kind === 'user' ? [peerId, force] : [peerId, force];
      const result = await safeAwaitCall(manager(), method, args);
      if(result !== undefined && config.cacheTtlMs > 0) cache.set(key, result);
      return result;
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, promise);
    return promise;
  };

  return {
    getUserFull(peerId, force = false) {
      return load('user', peerId, !!force, 'getUserFull');
    },
    getChatFull(peerId, force = false) {
      return load('chat', peerId, !!force, 'getChatFull');
    },
    getCachedUserFull(peerId) {
      return cache.peek(`user:${peerId}`);
    },
    getCachedChatFull(peerId) {
      return cache.peek(`chat:${peerId}`);
    },
    invalidate(peerId) {
      return cache.delete(`user:${peerId}`) || cache.delete(`chat:${peerId}`);
    },
    clearCache() {
      cache.clear();
      inFlight.clear();
    },
    getStats() {
      return {...tracker.stats(), cache: cache.stats(), dedupHits, manager: !!manager()};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      cache.clear();
      inFlight.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.boosts — boost.core                                                     */
/* -------------------------------------------------------------------------- */

export type BoostsConfig = {cacheLimit: number; cacheTtlMs: number};

export function normalizeBoostsConfig(config: Record<string, any> = {}): BoostsConfig {
  return {
    cacheLimit: toInt(config.cacheLimit, 64, 0, 512),
    cacheTtlMs: toInt(config.cacheTtlMs, 60 * 1000, 0, 30 * 60 * 1000)
  };
}

export function createBoostsDomain(deps: DomainDeps): BoostsService & {dispose(): void} {
  const config = normalizeBoostsConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.cacheLimit, config.cacheTtlMs, now);
  const inFlight = createInFlightMap<any>();
  const tracker = makeTracker();
  const manager = () => getManager(deps.getRootScope, 'appBoostsManager');

  const cached = (key: string, force: boolean, task: () => Promise<any>) => {
    if(force) {
      cache.delete(key);
      inFlight.delete(key);
    }
    const hit = cache.get(key);
    if(hit !== undefined) return Promise.resolve(hit);
    const pending = inFlight.get(key);
    if(pending) return pending;
    const promise = trackedAsync(tracker, async() => {
      const result = await task();
      if(result !== undefined && config.cacheTtlMs > 0) cache.set(key, result);
      return result;
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, promise);
    return promise;
  };

  const summarizeStatus = (status: any) => {
    const level = Number(status?.level) || 0;
    const boosts = Number(status?.boosts) || 0;
    const nextLevelBoosts = Number(status?.next_level_boosts) || 0;
    const progress = nextLevelBoosts > 0 ? Math.min(1, Math.max(0, boosts / nextLevelBoosts)) : (level > 0 ? 1 : 0);
    const remaining = Math.max(0, nextLevelBoosts - boosts);
    return {level, boosts, nextLevelBoosts, progress, remaining, canBoost: remaining === 0, giftBoosts: Number(status?.gift_boosts) || 0};
  };

  return {
    getStatus(peerId, force = false) {
      return cached(`status:${peerId}`, !!force, () => safeAwaitCall(manager(), 'getBoostsStatus', [peerId]));
    },
    getList(peerId, options = {}) {
      const key = `list:${peerId}:${JSON.stringify(options ?? {})}`;
      return cached(key, false, () => safeAwaitCall(manager(), 'getBoostsList', [{peerId, ...options}]));
    },
    getMyBoosts(force = false) {
      return cached('my', !!force, () => safeAwaitCall(manager(), 'getMyBoosts', []));
    },
    summarizeStatus,
    clearCache() {
      cache.clear();
      inFlight.clear();
    },
    getStats() {
      return {...tracker.stats(), cache: cache.stats(), manager: !!manager()};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      cache.clear();
      inFlight.clear();
    }
  };
}

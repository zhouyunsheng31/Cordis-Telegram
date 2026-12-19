/*
 * Shared helpers for P3a business-domain service implementations.
 *
 * The domain services wrap existing tweb appManagers/helpers in real,
 * independently toggleable Cordis plugins. Everything here is dependency-free
 * (no Cordis, no rootScope singleton import) so it can be unit-tested and
 * bundled independently, and every external touch is guarded so a missing
 * manager or storage never crashes the app.
 */

import type {GetRootScope} from '../types';
import type {StorageService} from '../services/defs/storage';
import {resolveManagers, resolveRoot} from '../services/serviceUtils';

export type DomainClock = () => number;

export type DomainDeps = {
  getRootScope: GetRootScope;
  /** Injected `app.storage` service; optional for standalone tests. */
  storage?: StorageService | any;
  /** Resolved plugin config (already merged with manifest defaults). */
  config?: Record<string, any>;
  /** Injectable clock for cache TTL / throttle / duration tests. */
  now?: DomainClock;
  /** Session-domain event emitter (best effort, never throws). */
  emit?: (event: string, payload?: any) => void;
};

export function safeEmit(emit: DomainDeps['emit'], event: string, payload?: any): void {
  if(!emit) return;
  try {
    emit(event, payload);
  } catch {}
}

export function getManager(getRootScope: GetRootScope, name: string): any {
  try {
    return resolveManagers(getRootScope)?.[name];
  } catch {
    return undefined;
  }
}

export function getRoot(getRootScope: GetRootScope): any {
  try {
    return resolveRoot(getRootScope);
  } catch {
    return undefined;
  }
}

/** True when an injected service exists and its own availability probe (if any) passes. */
export function isInjectedAvailable(service: any): boolean {
  if(!service) return false;
  try {
    if(typeof service.isAvailable === 'function') return !!service.isAvailable();
  } catch {
    return false;
  }
  return true;
}

/** Prefer an injected service when healthy; else fall back to a rootScope manager. */
export function resolveServiceOrManager(injected: any, getRootScope: GetRootScope, managerName: string): any {
  if(isInjectedAvailable(injected)) return injected;
  return getManager(getRootScope, managerName);
}

export function safeCall(target: any, method: string, args: any[] = []): any {
  if(!target) return undefined;
  try {
    const fn = target[method];
    if(typeof fn !== 'function') return undefined;
    return fn.apply(target, args);
  } catch {
    return undefined;
  }
}

export async function safeAwaitCall(target: any, method: string, args: any[] = []): Promise<any> {
  try {
    const result = safeCall(target, method, args);
    return await result;
  } catch {
    return undefined;
  }
}

export function toInt(value: any, fallback: number, min: number, max: number): number {
  const number = typeof value === 'number' ? value : Number(value);
  if(!Number.isFinite(number)) return fallback;
  const rounded = Math.floor(number);
  if(rounded < min) return min;
  if(rounded > max) return max;
  return rounded;
}

export function toBoolean(value: any, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function toStringArray(value: any): string[] | undefined {
  if(!Array.isArray(value)) return undefined;
  const result: string[] = [];
  for(const item of value) {
    if(typeof item !== 'string') continue;
    const normalized = item.trim();
    if(normalized && !result.includes(normalized)) result.push(normalized);
  }
  return result;
}

export type LruCacheStats = {
  size: number;
  maxEntries: number;
  ttlMs: number;
  hits: number;
  misses: number;
  evictions: number;
  expired: number;
};

type CacheEntry<V> = {value: V; expiresAt: number};

/**
 * Small LRU + TTL cache used by media/stickers/search/stories/contacts.
 * Values are returned by reference; callers own mutation safety.
 */
export class LruTtlCache<K, V> {
  private map = new Map<K, CacheEntry<V>>();
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private expired = 0;

  constructor(
    public maxEntries: number,
    public ttlMs: number,
    private now: DomainClock = Date.now
  ) {
    this.maxEntries = Math.max(0, Math.floor(maxEntries || 0));
    this.ttlMs = Math.max(0, Number(ttlMs) || 0);
  }

  get size(): number {
    return this.map.size;
  }

  private isExpired(entry: CacheEntry<V>): boolean {
    return this.ttlMs > 0 && entry.expiresAt <= this.now();
  }

  peek(key: K): V | undefined {
    const entry = this.map.get(key);
    if(!entry) return undefined;
    if(this.isExpired(entry)) {
      this.map.delete(key);
      this.expired++;
      return undefined;
    }
    return entry.value;
  }

  get(key: K): V | undefined {
    const entry = this.map.get(key);
    if(!entry) {
      this.misses++;
      return undefined;
    }
    if(this.isExpired(entry)) {
      this.map.delete(key);
      this.expired++;
      this.misses++;
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits++;
    return entry.value;
  }

  has(key: K): boolean {
    return this.peek(key) !== undefined;
  }

  set(key: K, value: V, ttlMs?: number): boolean {
    if(this.maxEntries <= 0) return false;
    if(this.map.has(key)) this.map.delete(key);
    while(this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next();
      if(oldest.done) break;
      this.map.delete(oldest.value);
      this.evictions++;
    }
    const effectiveTtl = ttlMs === undefined ? this.ttlMs : Math.max(0, Number(ttlMs) || 0);
    this.map.set(key, {
      value,
      expiresAt: effectiveTtl > 0 ? this.now() + effectiveTtl : Number.POSITIVE_INFINITY
    });
    return true;
  }

  delete(key: K): boolean {
    return this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  keys(): K[] {
    return [...this.map.keys()];
  }

  stats(): LruCacheStats {
    return {
      size: this.map.size,
      maxEntries: this.maxEntries,
      ttlMs: this.ttlMs,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      expired: this.expired
    };
  }
}

/** Storage facade that tolerates missing/unavailable `app.storage`. */
export function getLocalStorageApi(storage: DomainDeps['storage']): {
  getJSON(key: string, fallback?: any): any;
  setJSON(key: string, value: any): boolean;
  remove(key: string): boolean;
} {
  const target = storage?.local ?? storage;
  return {
    getJSON(key: string, fallback: any = undefined) {
      if(!target || typeof target.getJSON !== 'function') return fallback;
      try {
        const value = target.getJSON(key, fallback);
        return value === undefined ? fallback : value;
      } catch {
        return fallback;
      }
    },
    setJSON(key: string, value: any) {
      if(!target || typeof target.setJSON !== 'function') return false;
      try {
        return !!target.setJSON(key, value);
      } catch {
        return false;
      }
    },
    remove(key: string) {
      if(!target || typeof target.remove !== 'function') return false;
      try {
        return !!target.remove(key);
      } catch {
        return false;
      }
    }
  };
}

export function readPersistedList<T = any>(api: ReturnType<typeof getLocalStorageApi>, key: string, max: number): T[] {
  const value = api.getJSON(key, []);
  if(!Array.isArray(value)) return [];
  return value.slice(0, Math.max(0, max)) as T[];
}

export function writePersistedList(api: ReturnType<typeof getLocalStorageApi>, key: string, list: any[], max: number): boolean {
  const trimmed = list.slice(0, Math.max(0, max));
  return api.setJSON(key, trimmed);
}

/** Serializes async work per key, so duplicate calls share one in-flight promise. */
export function createInFlightMap<V>() {
  const map = new Map<string, Promise<V>>();
  return {
    has(key: string) {
      return map.has(key);
    },
    get(key: string) {
      return map.get(key);
    },
    set(key: string, promise: Promise<V>) {
      map.set(key, promise);
    },
    delete(key: string) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
    get size() {
      return map.size;
    }
  };
}

/** Limits concurrent async tasks (media downloads / preload). */
export function createConcurrencyLimiter(maxConcurrent: number) {
  const limit = Math.max(1, Math.floor(maxConcurrent || 1));
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    if(active >= limit) return;
    const run = queue.shift();
    if(run) run();
  };
  return {
    get active() {
      return active;
    },
    get queued() {
      return queue.length;
    },
    run<T>(task: () => Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const start = () => {
          active++;
          Promise.resolve()
          .then(task)
          .then(resolve, reject)
          .finally(() => {
            active--;
            next();
          });
        };
        if(active < limit) start();
        else queue.push(start);
      });
    }
  };
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (value: number) => (value < 10 ? '0' + value : '' + value);
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

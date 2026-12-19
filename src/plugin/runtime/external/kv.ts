/*
 * Quota-limited private KV store for external plugins.
 *
 * The store lives on the host side (never inside the sandbox). Keys are namespaced
 * by plugin id and every operation is checked against per-plugin quota. Values
 * are stored as JSON text so size accounting is exact and host objects cannot be
 * mutated by reference. P4b layers IndexedDB/localStorage persistence on top via
 * a change listener; quotas are re-checked when persisted entries are hydrated.
 */

import {ExternalRuntimeError} from '../../sdk/external/errors';
import {isJsonValue, utf8ByteLength} from '../../sdk/external/json';
import type {ExternalKVQuota} from '../../sdk/external/types';
import {resolveExternalKVQuota} from './limits';

type Entry = {json: string; bytes: number};

export type ExternalKVStats = {
  entries: number;
  usedBytes: number;
  limits: ExternalKVQuota;
};

export type ExternalKVChange =
  | {type: 'set'; pluginId: string; key: string; value: any}
  | {type: 'delete'; pluginId: string; key: string}
  | {type: 'clear'; pluginId: string};

export type ExternalKVChangeListener = (change: ExternalKVChange) => void;

export type ExternalKVHydrationResult = {
  loaded: number;
  skipped: number;
  keys: string[];
};

export class ExternalKVStore {
  private readonly stores = new Map<string, Map<string, Entry>>();
  private readonly quota: ExternalKVQuota;
  private changeListener: ExternalKVChangeListener | undefined;

  constructor(quota?: Partial<ExternalKVQuota>) {
    this.quota = resolveExternalKVQuota(quota);
  }

  getQuota(): ExternalKVQuota {
    return {...this.quota};
  }

  /** Attach the persistence bridge; pass undefined to detach (e.g. on dispose). */
  setChangeListener(listener: ExternalKVChangeListener | undefined): void {
    this.changeListener = listener;
  }

  private notify(change: ExternalKVChange): void {
    try {
      this.changeListener?.(change);
    } catch {}
  }

  private mapFor(pluginId: string): Map<string, Entry> {
    let map = this.stores.get(pluginId);
    if(!map) {
      map = new Map();
      this.stores.set(pluginId, map);
    }
    return map;
  }

  private validateKey(pluginId: string, key: any): string {
    if(typeof key !== 'string' || !key.length) {
      throw new ExternalRuntimeError('E_INVALID_PARAM', 'storage key must be a non-empty string', {pluginId});
    }
    const bytes = utf8ByteLength(key);
    if(bytes > this.quota.maxKeyBytes) {
      throw new ExternalRuntimeError(
        'E_QUOTA_EXCEEDED',
        `storage key exceeds ${this.quota.maxKeyBytes} bytes`,
        {pluginId, keyBytes: bytes, maxKeyBytes: this.quota.maxKeyBytes}
      );
    }
    return key;
  }

  private usedBytes(map: Map<string, Entry>): number {
    let total = 0;
    for(const entry of map.values()) total += entry.bytes;
    return total;
  }

  get(pluginId: string, key: string): any {
    const validKey = this.validateKey(pluginId, key);
    const entry = this.mapFor(pluginId).get(validKey);
    if(!entry) return null;
    try {
      return JSON.parse(entry.json);
    } catch {
      return null;
    }
  }

  private write(pluginId: string, key: any, value: any, notify: boolean): void {
    const validKey = this.validateKey(pluginId, key);
    if(value === undefined) {
      throw new ExternalRuntimeError('E_INVALID_PARAM', 'storage value must be JSON data (undefined is not allowed)', {pluginId});
    }
    if(!isJsonValue(value)) {
      throw new ExternalRuntimeError('E_INVALID_PARAM', 'storage value must be plain JSON data', {pluginId});
    }
    let json: string;
    try {
      json = JSON.stringify(value);
    } catch {
      throw new ExternalRuntimeError('E_INVALID_PARAM', 'storage value is not JSON-serializable', {pluginId});
    }
    const valueBytes = utf8ByteLength(json);
    if(valueBytes > this.quota.maxValueBytes) {
      throw new ExternalRuntimeError(
        'E_QUOTA_EXCEEDED',
        `storage value exceeds ${this.quota.maxValueBytes} bytes`,
        {pluginId, key: validKey, valueBytes, maxValueBytes: this.quota.maxValueBytes}
      );
    }

    const map = this.mapFor(pluginId);
    const existing = map.get(validKey);
    const nextEntries = map.size + (existing ? 0 : 1);
    if(nextEntries > this.quota.maxEntries) {
      throw new ExternalRuntimeError(
        'E_QUOTA_EXCEEDED',
        `storage entry limit reached (${this.quota.maxEntries})`,
        {pluginId, entries: map.size, maxEntries: this.quota.maxEntries}
      );
    }
    const totalBytes = this.usedBytes(map) - (existing?.bytes ?? 0) + valueBytes;
    if(totalBytes > this.quota.maxTotalBytes) {
      throw new ExternalRuntimeError(
        'E_QUOTA_EXCEEDED',
        `storage total size limit reached (${this.quota.maxTotalBytes} bytes)`,
        {pluginId, usedBytes: totalBytes, maxTotalBytes: this.quota.maxTotalBytes}
      );
    }
    map.set(validKey, {json, bytes: valueBytes});
    if(notify) this.notify({type: 'set', pluginId, key: validKey, value: JSON.parse(json)});
  }

  set(pluginId: string, key: string, value: any): void {
    this.write(pluginId, key, value, true);
  }

  delete(pluginId: string, key: string): boolean {
    const validKey = this.validateKey(pluginId, key);
    const deleted = this.mapFor(pluginId).delete(validKey);
    if(deleted) this.notify({type: 'delete', pluginId, key: validKey});
    return deleted;
  }

  keys(pluginId: string): string[] {
    return [...this.mapFor(pluginId).keys()];
  }

  stats(pluginId: string): ExternalKVStats {
    const map = this.mapFor(pluginId);
    return {
      entries: map.size,
      usedBytes: this.usedBytes(map),
      limits: {...this.quota}
    };
  }

  dump(pluginId: string): Record<string, any> {
    const result: Record<string, any> = {};
    for(const key of this.mapFor(pluginId).keys()) result[key] = this.get(pluginId, key);
    return result;
  }

  /**
   * Load persisted entries for one plugin. Invalid/oversized entries are
   * skipped and reported (never throws past the quota check of one entry);
   * existing in-memory entries are kept in place.
   */
  hydratePlugin(pluginId: string, entries: Record<string, any>): ExternalKVHydrationResult {
    const result: ExternalKVHydrationResult = {loaded: 0, skipped: 0, keys: []};
    if(!entries || typeof entries !== 'object') return result;
    for(const key of Object.keys(entries).sort()) {
      try {
        const value = entries[key];
        if(value === undefined || !isJsonValue(value)) {
          result.skipped++;
          continue;
        }
        // Skip already-present keys instead of counting them twice.
        if(this.mapFor(pluginId).has(key)) {
          result.skipped++;
          continue;
        }
        this.write(pluginId, key, value, false);
        result.loaded++;
        result.keys.push(key);
      } catch {
        result.skipped++;
      }
    }
    return result;
  }

  clearPlugin(pluginId: string, options: {persist?: boolean} = {}): void {
    const existed = this.stores.delete(pluginId);
    if(existed && options.persist !== false) this.notify({type: 'clear', pluginId});
  }

  clearAll(options: {persist?: boolean} = {}): void {
    const ids = [...this.stores.keys()];
    this.stores.clear();
    if(options.persist !== false) {
      for(const pluginId of ids) this.notify({type: 'clear', pluginId});
    }
  }
}

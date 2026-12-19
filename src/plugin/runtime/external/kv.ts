/*
 * Quota-limited private KV store for external plugins.
 *
 * The store lives on the host side (never inside the sandbox). Keys are namespaced
 * by plugin id and every operation is checked against per-plugin quota. Values
 * are stored as JSON text so size accounting is exact and host objects cannot be
 * mutated by reference. P2b keeps this in memory; persistence can be layered on
 * top later (IndexedDB / localStorage) without changing the SDK.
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

export class ExternalKVStore {
  private readonly stores = new Map<string, Map<string, Entry>>();
  private readonly quota: ExternalKVQuota;

  constructor(quota?: Partial<ExternalKVQuota>) {
    this.quota = resolveExternalKVQuota(quota);
  }

  getQuota(): ExternalKVQuota {
    return {...this.quota};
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

  set(pluginId: string, key: string, value: any): void {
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
  }

  delete(pluginId: string, key: string): boolean {
    const validKey = this.validateKey(pluginId, key);
    return this.mapFor(pluginId).delete(validKey);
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

  clearPlugin(pluginId: string): void {
    this.stores.delete(pluginId);
  }

  clearAll(): void {
    this.stores.clear();
  }
}

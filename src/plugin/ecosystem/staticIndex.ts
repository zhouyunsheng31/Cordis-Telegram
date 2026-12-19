/*
 * P4b static signed index format (no backend service).
 *
 * A static index is a plain JSON document hosted on any static HTTP(S) host
 * (or injected locally as JSON). It lists plugin versions with a SHA-256 of
 * the exact package resource bytes and an optional (default-required)
 * detached Ed25519 signature by a host-trusted publisher key.
 *
 * Example:
 * {
 *   "schemaVersion": 1,
 *   "indexId": "example-static",
 *   "updatedAt": "2026-12-19T00:00:00Z",
 *   "sequence": 3,
 *   "plugins": [
 *     {
 *       "id": "org.example.word-count",
 *       "version": "1.1.0",
 *       "apiVersion": "^1.0.0",
 *       "url": "./packages/word-count-1.1.0.json",
 *       "sha256": "<64 hex over package JSON bytes>",
 *       "publisherKeyId": "example-01",
 *       "signature": "<base64 Ed25519 signature over package JSON bytes>"
 *     }
 *   ],
 *   "revoked": [{"id": "org.example.old", "version": "1.0.0", "reason": "security"}]
 * }
 *
 * Package resource body is JSON `{manifest, source}`; the index `sha256`
 * and `signature` are over the exact body bytes (so manifest + all code are
 * covered). The package may also embed `signature` metadata, but the index
 * entry signature + trusted key is authoritative.
 */

import {ExternalRuntimeError} from '../sdk/external/errors';
import {isPlainObject} from '../sdk/external/json';
import {checkPermissionName} from '../sdk/external/permissions';
import {isValidRange, isValidVersion} from '../semver';

export const STATIC_INDEX_SCHEMA_VERSION = 1;
export const STATIC_INDEX_MAX_BYTES = 1024 * 1024;
export const STATIC_INDEX_MAX_ENTRIES = 512;
export const STATIC_INDEX_MAX_REVOCATIONS = 1024;

const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const SIGNATURE_RE = /^[A-Za-z0-9+/=_-]{32,256}$/;
const URL_RE = /^(https?:|\.{0,2}\/|[a-z0-9][a-z0-9._-]*\/)/i;

export type StaticIndexEntry = {
  id: string;
  version: string;
  apiVersion?: string;
  url: string;
  sha256: string;
  publisherKeyId?: string;
  signature?: string;
  sizeBytes?: number;
  permissions?: string[];
  revoked?: boolean;
  revokedReason?: string;
  publishedAt?: string;
};

export type StaticIndexRevocation = {
  id: string;
  version?: string;
  reason?: string;
  revokedAt?: string;
};

export type StaticPluginIndex = {
  schemaVersion: 1;
  indexId?: string;
  updatedAt?: string;
  sequence?: number;
  plugins: StaticIndexEntry[];
  revoked?: StaticIndexRevocation[];
};

function invalid(message: string): never {
  throw new ExternalRuntimeError('E_INDEX_INVALID', message);
}

function checkString(value: any, field: string, maxLength: number, minLength = 0): string {
  if(typeof value !== 'string') invalid(`static index ${field} must be a string`);
  if(value.length < minLength) invalid(`static index ${field} is required`);
  if(value.length > maxLength) invalid(`static index ${field} exceeds ${maxLength} characters`);
  return value;
}

function normalizePermissionList(raw: any, field: string): string[] | undefined {
  if(raw === undefined) return undefined;
  if(!Array.isArray(raw)) invalid(`static index ${field} must be an array of capability strings`);
  if(raw.length > 64) invalid(`static index ${field} has too many entries`);
  const result: string[] = [];
  const seen = new Set<string>();
  for(const item of raw) {
    if(typeof item !== 'string') invalid(`static index ${field} entries must be strings`);
    const check = checkPermissionName(item);
    if(!check.allowed) {
      throw new ExternalRuntimeError(
        check.code === 'E_PERMISSION_FORBIDDEN' ? 'E_PERMISSION_FORBIDDEN' : 'E_INDEX_INVALID',
        `static index ${field}: ${check.reason}`,
        {permission: item}
      );
    }
    if(seen.has(item)) continue;
    seen.add(item);
    result.push(item);
  }
  return result;
}

function validateUrl(raw: any, field: string): string {
  const url = checkString(raw, field, 1024, 1).trim();
  if(url.startsWith('javascript:') || url.startsWith('data:') || url.startsWith('//')) {
    invalid(`static index ${field} must be a relative path or http(s) URL (got "${url.slice(0, 32)}")`);
  }
  if(/^[a-z][a-z0-9+.-]*:/i.test(url)) {
    if(!/^https?:\/\//i.test(url)) invalid(`static index ${field} only supports http(s) or relative URLs`);
  } else if(!URL_RE.test(url)) {
    invalid(`static index ${field} is not a safe relative URL`);
  }
  return url;
}

function normalizeEntry(raw: any, index: number): StaticIndexEntry {
  if(!isPlainObject(raw)) invalid(`static index plugins[${index}] must be an object`);
  const allowed = new Set([
    'id', 'version', 'apiVersion', 'url', 'sha256', 'publisherKeyId', 'signature',
    'sizeBytes', 'permissions', 'revoked', 'revokedReason', 'publishedAt'
  ]);
  for(const key of Object.keys(raw)) {
    if(!allowed.has(key)) invalid(`static index plugins[${index}].${key} is not supported`);
  }
  const id = checkString(raw.id, `plugins[${index}].id`, 80, 1);
  if(!PLUGIN_ID_RE.test(id)) invalid(`static index plugins[${index}].id "${id}" is invalid`);
  const version = checkString(raw.version, `plugins[${index}].version`, 64, 1);
  if(!isValidVersion(version)) invalid(`static index plugins[${index}].version "${version}" is not valid semver`);
  const entry: StaticIndexEntry = {
    id,
    version,
    url: validateUrl(raw.url, `plugins[${index}].url`),
    sha256: checkString(raw.sha256, `plugins[${index}].sha256`, 64, 64).toLowerCase()
  };
  if(!SHA256_RE.test(entry.sha256)) invalid(`static index plugins[${index}].sha256 must be 64 hex characters`);
  if(raw.apiVersion !== undefined) {
    const apiVersion = checkString(raw.apiVersion, `plugins[${index}].apiVersion`, 64, 1);
    if(!isValidRange(apiVersion)) invalid(`static index plugins[${index}].apiVersion is not a valid semver range`);
    entry.apiVersion = apiVersion;
  }
  if(raw.publisherKeyId !== undefined) {
    entry.publisherKeyId = checkString(raw.publisherKeyId, `plugins[${index}].publisherKeyId`, 128, 1);
  }
  if(raw.signature !== undefined) {
    const signature = checkString(raw.signature, `plugins[${index}].signature`, 256, 32);
    if(!SIGNATURE_RE.test(signature)) invalid(`static index plugins[${index}].signature must be base64/hex`);
    entry.signature = signature;
  }
  if(raw.sizeBytes !== undefined) {
    if(typeof raw.sizeBytes !== 'number' || !Number.isFinite(raw.sizeBytes) || raw.sizeBytes < 0 || raw.sizeBytes > 16 * 1024 * 1024) {
      invalid(`static index plugins[${index}].sizeBytes must be a reasonable non-negative number`);
    }
    entry.sizeBytes = Math.floor(raw.sizeBytes);
  }
  if(raw.permissions !== undefined) {
    entry.permissions = normalizePermissionList(raw.permissions, `plugins[${index}].permissions`);
  }
  if(raw.revoked !== undefined) {
    if(typeof raw.revoked !== 'boolean') invalid(`static index plugins[${index}].revoked must be a boolean`);
    entry.revoked = raw.revoked;
  }
  if(raw.revokedReason !== undefined) {
    entry.revokedReason = checkString(raw.revokedReason, `plugins[${index}].revokedReason`, 240);
  }
  if(raw.publishedAt !== undefined) {
    entry.publishedAt = checkString(raw.publishedAt, `plugins[${index}].publishedAt`, 64);
  }
  return entry;
}

function normalizeRevocation(raw: any, index: number): StaticIndexRevocation {
  if(!isPlainObject(raw)) invalid(`static index revoked[${index}] must be an object`);
  const allowed = new Set(['id', 'version', 'reason', 'revokedAt']);
  for(const key of Object.keys(raw)) {
    if(!allowed.has(key)) invalid(`static index revoked[${index}].${key} is not supported`);
  }
  const id = checkString(raw.id, `revoked[${index}].id`, 80, 1);
  if(!PLUGIN_ID_RE.test(id)) invalid(`static index revoked[${index}].id "${id}" is invalid`);
  const revocation: StaticIndexRevocation = {id};
  if(raw.version !== undefined) {
    const version = checkString(raw.version, `revoked[${index}].version`, 64, 1);
    if(!isValidVersion(version)) invalid(`static index revoked[${index}].version is not valid semver`);
    revocation.version = version;
  }
  if(raw.reason !== undefined) revocation.reason = checkString(raw.reason, `revoked[${index}].reason`, 240);
  if(raw.revokedAt !== undefined) revocation.revokedAt = checkString(raw.revokedAt, `revoked[${index}].revokedAt`, 64);
  return revocation;
}

export function normalizeStaticIndex(raw: any): StaticPluginIndex {
  if(!isPlainObject(raw)) invalid('static index must be a JSON object');
  const allowed = new Set(['schemaVersion', 'indexId', 'updatedAt', 'sequence', 'plugins', 'revoked']);
  for(const key of Object.keys(raw)) {
    if(!allowed.has(key)) invalid(`static index field "${key}" is not supported`);
  }
  if(raw.schemaVersion !== STATIC_INDEX_SCHEMA_VERSION) {
    invalid(`static index schemaVersion must be ${STATIC_INDEX_SCHEMA_VERSION}`);
  }
  if(raw.sequence !== undefined) {
    if(typeof raw.sequence !== 'number' || !Number.isFinite(raw.sequence) || raw.sequence < 0) {
      invalid('static index sequence must be a non-negative number');
    }
  }
  if(raw.indexId !== undefined) checkString(raw.indexId, 'indexId', 120);
  if(raw.updatedAt !== undefined) checkString(raw.updatedAt, 'updatedAt', 64);
  if(!Array.isArray(raw.plugins)) invalid('static index plugins must be an array');
  if(raw.plugins.length > STATIC_INDEX_MAX_ENTRIES) invalid(`static index has too many plugins (max ${STATIC_INDEX_MAX_ENTRIES})`);
  const plugins = raw.plugins.map((entry: any, index: number) => normalizeEntry(entry, index));
  const seen = new Set<string>();
  for(const entry of plugins) {
    const key = `${entry.id}@${entry.version}`;
    if(seen.has(key)) invalid(`static index has duplicate plugin entry ${key}`);
    seen.add(key);
  }
  const index: StaticPluginIndex = {schemaVersion: 1, plugins};
  if(raw.indexId !== undefined) index.indexId = raw.indexId;
  if(raw.updatedAt !== undefined) index.updatedAt = raw.updatedAt;
  if(raw.sequence !== undefined) index.sequence = raw.sequence;
  if(raw.revoked !== undefined) {
    if(!Array.isArray(raw.revoked)) invalid('static index revoked must be an array');
    if(raw.revoked.length > STATIC_INDEX_MAX_REVOCATIONS) invalid('static index has too many revocations');
    index.revoked = raw.revoked.map((item: any, i: number) => normalizeRevocation(item, i));
  }
  return index;
}

export function parseStaticIndex(input: string | object): StaticPluginIndex {
  let raw: any = input;
  if(typeof input === 'string') {
    if(input.length > STATIC_INDEX_MAX_BYTES) invalid(`static index exceeds ${STATIC_INDEX_MAX_BYTES} bytes`);
    try {
      raw = JSON.parse(input);
    } catch(error) {
      throw new ExternalRuntimeError('E_INDEX_INVALID', `static index is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return normalizeStaticIndex(raw);
}

export function resolveIndexEntryUrl(entry: Pick<StaticIndexEntry, 'url'>, baseUrl?: string): string {
  if(/^https?:\/\//i.test(entry.url)) return entry.url;
  if(!baseUrl) {
    throw new ExternalRuntimeError('E_INDEX_INVALID', `static index entry URL "${entry.url}" is relative but no index base URL is set`);
  }
  try {
    return new URL(entry.url, baseUrl).toString();
  } catch {
    throw new ExternalRuntimeError('E_INDEX_INVALID', `static index entry URL "${entry.url}" cannot be resolved against "${baseUrl}"`);
  }
}

export function isEntryRevoked(index: StaticPluginIndex | undefined, pluginId: string, version: string): {revoked: boolean; reason?: string} {
  if(!index) return {revoked: false};
  for(const entry of index.plugins ?? []) {
    if(entry.id === pluginId && entry.version === version && entry.revoked) {
      return {revoked: true, reason: entry.revokedReason ?? 'plugin version revoked by static index'};
    }
  }
  for(const revocation of index.revoked ?? []) {
    if(revocation.id !== pluginId) continue;
    if(revocation.version !== undefined && revocation.version !== version) continue;
    return {revoked: true, reason: revocation.reason ?? 'plugin revoked by static index'};
  }
  return {revoked: false};
}

export function isAnyVersionRevoked(index: StaticPluginIndex | undefined, pluginId: string, version: string): boolean {
  return isEntryRevoked(index, pluginId, version).revoked;
}

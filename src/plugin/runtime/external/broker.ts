/*
 * Capability Broker — the only path between an external plugin sandbox and
 * host state.
 *
 * Every invocation and every host call (storage / settings) is re-checked on
 * the host side against the plugin's explicit capability grant
 * (resource + operation + scope). There is no generic service proxy: the broker
 * understands a closed method list and a closed permission catalog, so unknown
 * or forbidden capabilities fail closed even if a plugin calls the raw host
 * bridge directly. Grant/revoke bumps `epoch`; adapters compare the epoch
 * before/after invocations so revoking a capability invalidates in-flight work.
 */

import {ExternalRuntimeError} from '../../sdk/external/errors';
import {cloneJsonValue, isJsonValue, isPlainObject, stringifyWithLimit, utf8ByteLength} from '../../sdk/external/json';
import {
  checkCapabilityGrant,
  checkPermissionName,
  createGrantSet,
  EXTERNAL_ALLOWED_EVENTS,
  requiredPermissionsForHostMethod,
  validateGrantRequest
} from '../../sdk/external/permissions';
import type {
  ExternalCapability,
  ExternalErrorInfo,
  ExternalPermission,
  ExternalPermissionCheck,
  JsonObject
} from '../../sdk/external/types';
import {ExternalKVStore, type ExternalKVStats} from './kv';

export type ExternalBrokerLog = (level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: any) => void;

export type CapabilityBrokerOptions = {
  pluginId: string;
  declaredPermissions: readonly string[];
  grantedPermissions?: readonly string[];
  kvStore?: ExternalKVStore;
  kvQuota?: Record<string, number>;
  settings?: JsonObject;
  maxMessageBytes: number;
  log?: ExternalBrokerLog;
};

export type BrokerHostCallEnvelope =
  | {ok: true; value: any}
  | {ok: false; error: {code: string; message: string; details?: Record<string, any>}};

function envelopeOk(value: any): BrokerHostCallEnvelope {
  return {ok: true, value: value === undefined ? null : value};
}

function envelopeError(code: string, message: string, details?: Record<string, any>): BrokerHostCallEnvelope {
  return {ok: false, error: {code, message, ...(details ? {details} : {})}};
}

export class CapabilityBroker {
  readonly pluginId: string;
  readonly declared: ReadonlySet<string>;
  private readonly grantedSet: Set<string>;
  private grantEpoch = 0;
  private readonly kvStore: ExternalKVStore;
  private readonly maxMessageBytes: number;
  private settings: JsonObject;
  private readonly log?: ExternalBrokerLog;
  private hostCallCount = 0;

  constructor(options: CapabilityBrokerOptions) {
    this.pluginId = options.pluginId;
    this.declared = new Set(options.declaredPermissions ?? []);
    for(const permission of this.declared) {
      const check = checkPermissionName(permission);
      if(!check.allowed) {
        throw new ExternalRuntimeError(
          check.code ?? 'E_PERMISSION_UNKNOWN',
          `Invalid declared capability "${permission}": ${check.reason}`,
          {pluginId: this.pluginId, permission}
        );
      }
    }
    this.grantedSet = new Set();
    if(options.grantedPermissions?.length) {
      const error = validateGrantRequest(this.declared, options.grantedPermissions);
      if(error) {
        throw new ExternalRuntimeError(
          error.code === 'E_PERMISSION_NOT_DECLARED' ? 'E_PERMISSION_NOT_DECLARED' : (error.code ?? 'E_PERMISSION_DENIED'),
          `Cannot grant capability "${error.permission}": ${error.reason}`,
          {pluginId: this.pluginId, permission: error.permission}
        );
      }
      for(const permission of options.grantedPermissions) this.grantedSet.add(permission);
    }
    this.kvStore = options.kvStore ?? new ExternalKVStore(options.kvQuota);
    this.maxMessageBytes = options.maxMessageBytes;
    this.settings = cloneJsonValue(options.settings ?? {});
    this.log = options.log;
  }

  getEpoch(): number {
    return this.grantEpoch;
  }

  listDeclared(): string[] {
    return [...this.declared];
  }

  listGranted(): string[] {
    return [...this.grantedSet];
  }

  private grantSet() {
    return createGrantSet(this.grantedSet, this.declared);
  }

  /** Pure check of a capability requirement (no throw). */
  check(required: ExternalPermission): ExternalPermissionCheck {
    this.hostCallCount++;
    const result = checkCapabilityGrant(this.grantSet(), required);
    if(!result.allowed) {
      this.log?.('debug', `capability denied for ${this.pluginId}: ${required} (${result.reason})`);
    }
    return result;
  }

  has(required: ExternalPermission): boolean {
    return this.check(required).allowed;
  }

  /** Throw ExternalRuntimeError when required capability is not granted. */
  assert(required: ExternalPermission): void {
    const result = this.check(required);
    if(result.allowed) return;
    throw new ExternalRuntimeError(
      result.code ?? 'E_PERMISSION_DENIED',
      result.reason ?? `capability "${required}" denied`,
      {pluginId: this.pluginId, permission: required, capability: result.capability}
    );
  }

  /**
   * Authorize an invocation (command/renderer/event) against a list of required
   * capabilities. Returns an error info or null when allowed.
   */
  authorize(required: ExternalPermission[]): ExternalErrorInfo | null {
    for(const permission of required) {
      const result = this.check(permission);
      if(!result.allowed) {
        return {
          code: result.code ?? 'E_PERMISSION_DENIED',
          message: result.reason ?? `capability "${permission}" denied`,
          details: {pluginId: this.pluginId, permission, capability: result.capability}
        };
      }
    }
    return null;
  }

  /** Explicitly grant declared capabilities. Increments the grant epoch. */
  grant(permissions: readonly ExternalPermission[]): string[] {
    if(!Array.isArray(permissions)) {
      throw new ExternalRuntimeError('E_INVALID_PARAM', 'grant expects an array of capability strings', {pluginId: this.pluginId});
    }
    const error = validateGrantRequest(this.declared, permissions);
    if(error) {
      throw new ExternalRuntimeError(
        error.code === 'E_PERMISSION_NOT_DECLARED' ? 'E_PERMISSION_NOT_DECLARED' : (error.code ?? 'E_PERMISSION_DENIED'),
        `Cannot grant capability "${error.permission}": ${error.reason}`,
        {pluginId: this.pluginId, permission: error.permission, capability: error.capability}
      );
    }
    let changed = false;
    for(const permission of permissions) {
      if(!this.grantedSet.has(permission)) {
        this.grantedSet.add(permission);
        changed = true;
      }
    }
    if(changed) this.bumpEpoch();
    return this.listGranted();
  }

  /** Revoke capabilities. Increments the grant epoch even if nothing was granted. */
  revoke(permissions: readonly ExternalPermission[]): string[] {
    if(!Array.isArray(permissions)) {
      throw new ExternalRuntimeError('E_INVALID_PARAM', 'revoke expects an array of capability strings', {pluginId: this.pluginId});
    }
    for(const permission of permissions) {
      const nameCheck = checkPermissionName(permission);
      if(!nameCheck.allowed) {
        throw new ExternalRuntimeError(
          nameCheck.code ?? 'E_PERMISSION_UNKNOWN',
          `Cannot revoke capability "${String(permission)}": ${nameCheck.reason}`,
          {pluginId: this.pluginId, permission}
        );
      }
      this.grantedSet.delete(permission);
    }
    this.bumpEpoch();
    return this.listGranted();
  }

  private bumpEpoch(): void {
    this.grantEpoch++;
  }

  updateSettings(settings: JsonObject | undefined): void {
    const next = settings && isJsonValue(settings) ? cloneJsonValue(settings) : {};
    this.settings = next;
  }

  getSettings(): JsonObject {
    return cloneJsonValue(this.settings);
  }

  getKVStats(): ExternalKVStats {
    return this.kvStore.stats(this.pluginId);
  }

  dumpKV(): Record<string, any> {
    return this.kvStore.dump(this.pluginId);
  }

  clearKV(): void {
    this.kvStore.clearPlugin(this.pluginId);
  }

  getHostCallCount(): number {
    return this.hostCallCount;
  }

  private checkEventPermission(eventName: string): ExternalErrorInfo | null {
    const auth = this.authorize(['events.subscribe:external']);
    if(auth) return auth;
    if(!EXTERNAL_ALLOWED_EVENTS.includes(eventName)) {
      return {
        code: 'E_PERMISSION_DENIED',
        message: `external event "${eventName}" is not in the allowed event set (${EXTERNAL_ALLOWED_EVENTS.join(', ')})`
      };
    }
    return null;
  }

  authorizeEvent(eventName: string): ExternalErrorInfo | null {
    return this.checkEventPermission(eventName);
  }

  /**
   * Handle a JSON-RPC host call coming from the QuickJS/Worker sandbox.
   * Always returns a JSON string envelope; never throws to the engine.
   */
  handleHostCall(method: string, paramsJson: string): string {
    this.hostCallCount++;
    const fail = (code: string, message: string, details?: Record<string, any>): string =>
      JSON.stringify(envelopeError(code, message, details));

    if(typeof method !== 'string' || !method) return fail('E_INVALID_PARAM', 'host call method must be a string');
    if(typeof paramsJson !== 'string') return fail('E_INVALID_PARAM', 'host call params must be JSON text');

    const paramBytes = utf8ByteLength(paramsJson);
    if(paramBytes > this.maxMessageBytes) {
      return fail('E_MESSAGE_TOO_LARGE', `host call params exceed ${this.maxMessageBytes} bytes`, {
        pluginId: this.pluginId,
        bytes: paramBytes,
        maxMessageBytes: this.maxMessageBytes
      });
    }

    let params: any;
    try {
      params = paramsJson ? JSON.parse(paramsJson) : {};
    } catch {
      return fail('E_INVALID_PARAM', 'host call params are not valid JSON');
    }
    if(!isPlainObject(params)) return fail('E_INVALID_PARAM', 'host call params must be a JSON object');

    const required = requiredPermissionsForHostMethod(method);
    if(!required) {
      const forbidden = /^(app\.|tg\.|account\.|session\.|network\.|dom\.|service\.|cordis\.|rootScope|managers|message\.send|chat\.|contacts\.|plugin\.)/i.test(method);
      return fail(
        forbidden ? 'E_PERMISSION_FORBIDDEN' : 'E_UNKNOWN_METHOD',
        forbidden ? `host method "${method}" is not exposed to external plugins` : `unknown host method "${method}"`
      );
    }
    const auth = this.authorize(required);
    if(auth) return fail(auth.code, auth.message, auth.details);

    let envelope: BrokerHostCallEnvelope;
    try {
      switch(method) {
        case 'storage.get': {
          const key = this.validateStorageKey(params.key);
          envelope = envelopeOk(this.kvStore.get(this.pluginId, key));
          break;
        }
        case 'storage.set': {
          const key = this.validateStorageKey(params.key);
          if(params.value === undefined) {
            return fail('E_INVALID_PARAM', 'storage.set requires a JSON value');
          }
          this.kvStore.set(this.pluginId, key, params.value);
          envelope = envelopeOk(true);
          break;
        }
        case 'storage.delete': {
          const key = this.validateStorageKey(params.key);
          envelope = envelopeOk(this.kvStore.delete(this.pluginId, key));
          break;
        }
        case 'settings.get': {
          envelope = envelopeOk(this.getSettings());
          break;
        }
        default:
          return fail('E_UNKNOWN_METHOD', `unknown host method "${method}"`);
      }
    } catch(error) {
      if(error instanceof ExternalRuntimeError) {
        return fail(error.code, error.message, error.details);
      }
      return fail('E_HOST_CALL', error instanceof Error ? error.message : String(error));
    }

    const result = stringifyWithLimit(envelope, this.maxMessageBytes);
    if(!result) {
      return fail('E_MESSAGE_TOO_LARGE', `host call result exceeds ${this.maxMessageBytes} bytes`, {
        pluginId: this.pluginId,
        maxMessageBytes: this.maxMessageBytes
      });
    }
    return result.json;
  }

  private validateStorageKey(key: any): string {
    if(typeof key !== 'string' || !key.length) {
      throw new ExternalRuntimeError('E_INVALID_PARAM', 'storage key must be a non-empty string', {pluginId: this.pluginId});
    }
    const bytes = utf8ByteLength(key);
    const quota = this.kvStore.getQuota();
    if(bytes > quota.maxKeyBytes) {
      throw new ExternalRuntimeError('E_QUOTA_EXCEEDED', `storage key exceeds ${quota.maxKeyBytes} bytes`, {
        pluginId: this.pluginId,
        keyBytes: bytes,
        maxKeyBytes: quota.maxKeyBytes
      });
    }
    return key;
  }
}

export type {ExternalCapability};

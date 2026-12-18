/*
 * Shared lazy-proxy helpers for the app service providers.
 *
 * The old tweb singletons (`rootScope`, `rootScope.managers`) are resolved at
 * call time, never at install time. A missing rootScope/manager therefore
 * yields harmless fallback values instead of throwing during startup or while
 * a provider plugin is being (un)loaded.
 */

import type {GetRootScope} from '../types';
import type {StorageApi, StorageService} from './defs/storage';

export function defaultGetRootScope(): any {
  return typeof window !== 'undefined' ? (window as any).rootScope : undefined;
}

export function resolveRoot(getRootScope: GetRootScope): any {
  try {
    return getRootScope?.();
  } catch(error) {
    console.error('[tweb-plugins] getRootScope failed', error);
    return undefined;
  }
}

export function resolveManagers(getRootScope: GetRootScope): any {
  try {
    return resolveRoot(getRootScope)?.managers;
  } catch {
    return undefined;
  }
}

/** Forward a lazy proxy to an object resolved on every operation. */
export function createForwardProxy(getTarget: () => any): any {
  return new Proxy({}, {
    get(_target, prop) {
      if(prop === 'then' || typeof prop === 'symbol') return undefined;
      const target = getTarget();
      if(!target) return undefined;
      try {
        const value = target[prop];
        return typeof value === 'function' ? value.bind(target) : value;
      } catch {
        return undefined;
      }
    },
    set(_target, prop, value) {
      const target = getTarget();
      if(!target) return false;
      try {
        target[prop] = value;
        return true;
      } catch {
        return false;
      }
    },
    has(_target, prop) {
      const target = getTarget();
      try {
        return !!target && prop in target;
      } catch {
        return false;
      }
    },
    ownKeys() {
      const target = getTarget();
      if(!target) return [];
      try {
        return Reflect.ownKeys(target);
      } catch {
        return [];
      }
    },
    getOwnPropertyDescriptor(_target, prop) {
      const target = getTarget();
      if(!target) return undefined;
      try {
        return Object.getOwnPropertyDescriptor(target, prop);
      } catch {
        return undefined;
      }
    }
  });
}

function asyncNoop(): (..._args: any[]) => Promise<undefined> {
  return (..._args: any[]) => Promise.resolve(undefined);
}

const MANAGER_SAFE_DEFAULTS = new Set<PropertyKey>(['isAvailable', 'getManager']);

/**
 * Facade for one manager in `rootScope.managers` (e.g. `appMessagesManager`).
 * Extra convenience members are merged in front of the manager.
 */
export function createManagerFacade(
  getRootScope: GetRootScope,
  managerName: string,
  extras: Record<string, any> = {}
): any {
  const getManager = () => {
    const managers = resolveManagers(getRootScope);
    if(!managers) return undefined;
    try {
      return managers[managerName];
    } catch {
      return undefined;
    }
  };

  const mergedExtras: Record<string, any> = {
    getManager: () => getManager(),
    isAvailable: () => !!resolveManagers(getRootScope),
    ...extras
  };

  return new Proxy({}, {
    get(_target, prop) {
      if(prop === '__service') return true;
      if(prop === '__managerName') return managerName;
      if(prop === 'then' || typeof prop === 'symbol') return undefined;
      if(Object.prototype.hasOwnProperty.call(mergedExtras, prop)) {
        return mergedExtras[prop];
      }

      const manager = getManager();
      if(!manager) {
        // `isAvailable` and `getManager` are answered above; every other unknown
        // member behaves like an async manager method with no manager behind it.
        if(MANAGER_SAFE_DEFAULTS.has(prop)) return undefined;
        return asyncNoop();
      }
      try {
        const value = manager[prop];
        if(typeof value === 'function') return value.bind(manager);
        return value;
      } catch {
        return asyncNoop();
      }
    },
    has(_target, prop) {
      if(prop === '__service' || prop === '__managerName' || Object.prototype.hasOwnProperty.call(mergedExtras, prop)) return true;
      const manager = getManager();
      if(!manager) return false;
      try {
        return typeof prop === 'string' && prop in manager;
      } catch {
        return false;
      }
    },
    ownKeys() {
      const keys = new Set<string>(['__service', '__managerName', ...Object.keys(mergedExtras)]);
      const manager = getManager();
      if(manager) {
        try {
          for(const key of Object.keys(manager)) keys.add(key);
        } catch {}
      }
      return [...keys];
    }
  });
}

export function createRootScopeFacade(getRootScope: GetRootScope): any {
  return createForwardProxy(() => resolveRoot(getRootScope));
}

export function createManagersFacade(getRootScope: GetRootScope): any {
  return createForwardProxy(() => resolveManagers(getRootScope));
}

/* -------------------------------------------------------------------------- */
/* Storage                                                                    */
/* -------------------------------------------------------------------------- */

export function createStorageApi(store: () => Storage | undefined): StorageApi {
  const api: StorageApi = {
    get(key: string, fallback: any = undefined) {
      try {
        const raw = store()?.getItem(key);
        return raw === null || raw === undefined ? fallback : raw;
      } catch {
        return fallback;
      }
    },
    set(key: string, value: any) {
      try {
        store()?.setItem(key, String(value));
        return true;
      } catch {
        return false;
      }
    },
    remove(key: string) {
      try {
        store()?.removeItem(key);
        return true;
      } catch {
        return false;
      }
    },
    getJSON(key: string, fallback: any = undefined) {
      const raw = api.get(key, undefined);
      if(raw === undefined) return fallback;
      try {
        return JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    setJSON(key: string, value: any) {
      try {
        return api.set(key, JSON.stringify(value));
      } catch {
        return false;
      }
    }
  };
  return api;
}

export function createStorageService(): StorageService {
  const localStore = () => (typeof localStorage !== 'undefined' ? localStorage : undefined);
  const sessionStore = () => (typeof sessionStorage !== 'undefined' ? sessionStorage : undefined);
  const local = createStorageApi(localStore);
  const session = createStorageApi(sessionStore);
  const root = createStorageApi(localStore);
  return {
    get: root.get,
    set: root.set,
    remove: root.remove,
    getJSON: root.getJSON,
    setJSON: root.setJSON,
    local,
    session,
    isAvailable: () => typeof localStorage !== 'undefined' || typeof sessionStorage !== 'undefined'
  };
}

/* -------------------------------------------------------------------------- */
/* Legacy app-bridge helpers                                                  */
/* -------------------------------------------------------------------------- */

export function createEventsFacade(getRootScope: GetRootScope) {
  const scope = () => resolveRoot(getRootScope);

  const events = {
    on(event: string, listener: (...args: any[]) => any): () => void {
      const target = scope();
      if(!target || typeof target.addEventListener !== 'function') return () => {};
      target.addEventListener(event, listener);
      let disposed = false;
      return () => {
        if(disposed) return;
        disposed = true;
        try {
          target.removeEventListener?.(event, listener);
        } catch {}
      };
    },
    once(event: string, listener: (...args: any[]) => any): () => void {
      let off: () => void;
      off = events.on(event, (...args: any[]) => {
        off?.();
        listener(...args);
      });
      return () => off?.();
    },
    emit(event: string, ...args: any[]): boolean {
      const target = scope();
      if(!target) return false;
      try {
        if(typeof target.dispatchEventSingle === 'function') {
          target.dispatchEventSingle(event, ...args);
        } else if(typeof target.dispatchEvent === 'function') {
          target.dispatchEvent(event, ...args);
        } else {
          return false;
        }
        return true;
      } catch {
        return false;
      }
    },
    dispatchEvent(event: string, ...args: any[]): boolean {
      return events.emit(event, ...args);
    }
  };

  return events;
}

export function createLangFacade(getRootScope: GetRootScope) {
  const lang = {
    current(): string {
      try {
        return (typeof document !== 'undefined' && document.documentElement.lang) ||
          (typeof localStorage !== 'undefined' && localStorage.getItem('language')) ||
          'en';
      } catch {
        return 'en';
      }
    },
    getLangCode(): string {
      return lang.current();
    },
    async format(key: string, ...args: any[]): Promise<string> {
      const mod: any = await import('@lib/langPack');
      return mod.default.format(key, ...args);
    },
    getManager() {
      return resolveManagers(getRootScope)?.appLangPackManager;
    }
  };
  return lang;
}

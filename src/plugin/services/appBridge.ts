/*
 * Service bridge: exposes tweb's existing global singletons as Cordis services
 * (`app.*` / `tg.*`) without changing any old code.
 *
 * Every manager facade is a lazy Proxy: no rootScope access happens at install
 * time, and each method call resolves `rootScope.managers.<manager>` at call
 * time. The app's managers are already async proxies (getProxiedManagers), so
 * calls return Promises just like the UI's own calls.
 */

import type {Context} from 'cordis';
import type {AppServiceName, BuiltinPlugin, GetRootScope} from '../types';

function defaultGetRootScope(): any {
  return typeof window !== 'undefined' ? (window as any).rootScope : undefined;
}

function resolveRoot(getRootScope: GetRootScope): any {
  try {
    return getRootScope?.();
  } catch(error) {
    console.error('[tweb-plugins] getRootScope failed', error);
    return undefined;
  }
}

function resolveManagers(getRootScope: GetRootScope): any {
  const scope = resolveRoot(getRootScope);
  return scope?.managers;
}

/** Forward a lazy proxy to an object resolved on every operation. */
function createForwardProxy(getTarget: () => any): any {
  return new Proxy({} as any, {
    get(_target, prop) {
      if(prop === 'then' || typeof prop === 'symbol') return undefined;
      const target = getTarget();
      if(!target) return undefined;
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set(_target, prop, value) {
      const target = getTarget();
      if(!target) return false;
      target[prop] = value;
      return true;
    },
    has(_target, prop) {
      const target = getTarget();
      return !!target && prop in target;
    },
    ownKeys() {
      const target = getTarget();
      return target ? Reflect.ownKeys(target) : [];
    },
    getOwnPropertyDescriptor(_target, prop) {
      const target = getTarget();
      return target ? Object.getOwnPropertyDescriptor(target, prop) : undefined;
    }
  });
}

/**
 * Facade for one manager in `rootScope.managers` (e.g. `appMessagesManager`).
 * Extra convenience members are merged in front of the manager.
 */
function createManagerFacade(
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

  return new Proxy({} as any, {
    get(_target, prop) {
      if(prop === '__service') return true;
      if(prop === '__managerName') return managerName;
      if(prop === 'then' || typeof prop === 'symbol') return undefined;
      if(Object.prototype.hasOwnProperty.call(extras, prop)) {
        return extras[prop];
      }
      if(prop === 'isAvailable') return () => !!resolveManagers(getRootScope);

      const manager = getManager();
      if(!manager) {
        return (..._args: any[]) => Promise.resolve(undefined);
      }
      const value = manager[prop];
      if(typeof value === 'function') return value.bind(manager);
      return value;
    },
    has(_target, prop) {
      if(prop === '__service' || prop === '__managerName' || Object.prototype.hasOwnProperty.call(extras, prop)) return true;
      const manager = getManager();
      return !!manager && typeof prop === 'string' && prop in manager;
    },
    ownKeys() {
      const keys = new Set<string>(['__service', '__managerName', ...Object.keys(extras)]);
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

function readStorage(store: () => Storage | undefined): Pick<Storage, never> | any {
  return {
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
      const raw = this.get(key, undefined);
      if(raw === undefined) return fallback;
      try {
        return JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    setJSON(key: string, value: any) {
      try {
        return this.set(key, JSON.stringify(value));
      } catch {
        return false;
      }
    }
  };
}

/** Build all `app.*` / `tg.*` services. Exported for tests. */
export function createAppServices(getRootScope: GetRootScope = defaultGetRootScope): Record<string, any> {
  const scope = () => resolveRoot(getRootScope);

  const rootScopeService = createForwardProxy(() => resolveRoot(getRootScope));
  const managersService = createForwardProxy(() => resolveManagers(getRootScope));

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
      if(typeof target.dispatchEventSingle === 'function') {
        target.dispatchEventSingle(event, ...args);
      } else if(typeof target.dispatchEvent === 'function') {
        target.dispatchEvent(event, ...args);
      } else {
        return false;
      }
      return true;
    },
    dispatchEvent(event: string, ...args: any[]): boolean {
      return events.emit(event, ...args);
    }
  };

  const localStore = () => (typeof localStorage !== 'undefined' ? localStorage : undefined);
  const sessionStore = () => (typeof sessionStorage !== 'undefined' ? sessionStorage : undefined);
  const storage = {
    ...readStorage(localStore),
    local: readStorage(localStore),
    session: readStorage(sessionStore)
  };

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

  const network = {
    getConnectionStatus() {
      return scope()?.getConnectionStatus?.() ?? {};
    },
    isOnline() {
      return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    },
    invokeApi(...args: any[]) {
      const api = resolveManagers(getRootScope)?.apiManager;
      if(!api || typeof api.invokeApi !== 'function') return Promise.resolve(undefined);
      return api.invokeApi(...args);
    }
  };

  const stateManager = () => resolveManagers(getRootScope)?.appStateManager;
  const settings = createManagerFacade(getRootScope, 'appStateManager', {
    getAll: () => stateManager()?.getState?.() ?? {},
    getSettings: () => stateManager()?.getState?.() ?? {}
  });

  const services: Partial<Record<AppServiceName, any>> = {
    'app.rootScope': rootScopeService,
    'app.managers': managersService,
    'app.messages': createManagerFacade(getRootScope, 'appMessagesManager'),
    'app.chats': createManagerFacade(getRootScope, 'appChatsManager'),
    'app.users': createManagerFacade(getRootScope, 'appUsersManager'),
    'app.peers': createManagerFacade(getRootScope, 'appPeersManager'),
    'app.files': createManagerFacade(getRootScope, 'apiFileManager'),
    'app.storage': storage,
    'app.network': network,
    'app.settings': settings,
    'app.state': createManagerFacade(getRootScope, 'appStateManager'),
    'app.events': events,
    'app.lang': lang,
    'app.stickers': createManagerFacade(getRootScope, 'appStickersManager'),
    'app.notifications': createManagerFacade(getRootScope, 'appNotificationsManager'),
    'app.calls': createManagerFacade(getRootScope, 'appCallsManager'),
    'app.stories': createManagerFacade(getRootScope, 'appStoriesManager'),
    'app.theme': createManagerFacade(getRootScope, 'appThemesManager'),
    'app.account': createManagerFacade(getRootScope, 'appAccountManager'),
    'app.drafts': createManagerFacade(getRootScope, 'appDraftsManager'),
    // aliases with the shorter `tg.` namespace
    'tg.rootScope': rootScopeService,
    'tg.managers': managersService,
    'tg.events': events,
    'tg.lang': lang
  };

  return services as Record<string, any>;
}

/** Cordis component: installs all app services; unloading removes them. */
export function applyAppBridge(ctx: Context, config: any = {}): void {
  const getRootScope: GetRootScope = config.getRootScope ?? defaultGetRootScope;
  const services = createAppServices(getRootScope);
  for(const [name, value] of Object.entries(services)) {
    (ctx as any).provide(name, value);
  }
}

export const appBridgePlugin: BuiltinPlugin = {
  manifest: {
    id: 'app-bridge',
    name: 'tweb App 服务桥',
    version: '0.1.0',
    description: '把 rootScope、appManagers 及常用 manager 以 app.* / tg.* Cordis 服务懒代理暴露，旧代码零改动。',
    order: 0,
    tags: ['core', 'bridge'],
    required: true
  },
  component: {
    name: 'app-bridge',
    apply: applyAppBridge
  }
};

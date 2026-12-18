/*
 * Default domain service implementations (providers).
 *
 * These factories wrap tweb's existing rootScope/appManagers in lazy proxies.
 * They are pure: no global side effects, no eager reads and no imports of UI
 * code. Provider plugins (`plugins/services/*`) call exactly one factory and
 * `ctx.provide(token, service)`; legacy `createAppServices` reuses them too.
 */

import type {GetRootScope} from '../types';
import {
  APP_ACCOUNT,
  APP_CHATS,
  APP_FILES,
  APP_MESSAGES,
  APP_NETWORK,
  APP_SETTINGS,
  APP_STATE,
  APP_STORAGE,
  APP_USERS,
  type AccountService,
  type ChatsService,
  type FilesService,
  type MessagesService,
  type NetworkService,
  type SettingsService,
  type StateService,
  type StorageService,
  type UsersService
} from './defs';
import {
  createManagerFacade,
  createStorageService,
  defaultGetRootScope,
  resolveManagers,
  resolveRoot
} from './serviceUtils';

export function createStorageServiceProxy(): StorageService {
  return createStorageService();
}

export function createNetworkService(getRootScope: GetRootScope = defaultGetRootScope): NetworkService {
  const scope = () => resolveRoot(getRootScope);
  return {
    getConnectionStatus() {
      try {
        return scope()?.getConnectionStatus?.() ?? {};
      } catch {
        return {};
      }
    },
    isOnline() {
      return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    },
    invokeApi(...args: any[]) {
      try {
        const api = resolveManagers(getRootScope)?.apiManager;
        if(!api || typeof api.invokeApi !== 'function') return Promise.resolve(undefined);
        return api.invokeApi(...args);
      } catch {
        return Promise.resolve(undefined);
      }
    },
    getTransportType() {
      try {
        return resolveManagers(getRootScope)?.apiManager?.getTransportType?.();
      } catch {
        return undefined;
      }
    },
    getManager() {
      try {
        return resolveManagers(getRootScope)?.apiManager;
      } catch {
        return undefined;
      }
    },
    isAvailable() {
      return !!resolveManagers(getRootScope);
    }
  };
}

export function createStateService(getRootScope: GetRootScope = defaultGetRootScope): StateService {
  return createManagerFacade(getRootScope, 'appStateManager') as StateService;
}

export function createSettingsService(getRootScope: GetRootScope = defaultGetRootScope): SettingsService {
  const getState = () => {
    try {
      return resolveManagers(getRootScope)?.appStateManager?.getState?.() ?? {};
    } catch {
      return {};
    }
  };

  return createManagerFacade(getRootScope, 'appStateManager', {
    getAll: getState,
    getSettings: getState
  }) as SettingsService;
}

export function createAccountService(getRootScope: GetRootScope = defaultGetRootScope): AccountService {
  const scope = () => resolveRoot(getRootScope);
  return createManagerFacade(getRootScope, 'appAccountManager', {
    getMyId() {
      try {
        return scope()?.getMyId?.();
      } catch {
        return undefined;
      }
    },
    getPremium() {
      try {
        return !!scope()?.getPremium?.();
      } catch {
        return false;
      }
    }
  }) as AccountService;
}

export function createUsersService(getRootScope: GetRootScope = defaultGetRootScope): UsersService {
  return createManagerFacade(getRootScope, 'appUsersManager') as UsersService;
}

export function createChatsService(getRootScope: GetRootScope = defaultGetRootScope): ChatsService {
  return createManagerFacade(getRootScope, 'appChatsManager') as ChatsService;
}

export function createMessagesService(getRootScope: GetRootScope = defaultGetRootScope): MessagesService {
  return createManagerFacade(getRootScope, 'appMessagesManager') as MessagesService;
}

export function createFilesService(getRootScope: GetRootScope = defaultGetRootScope): FilesService {
  const docs = () => {
    try {
      return resolveManagers(getRootScope)?.appDocsManager;
    } catch {
      return undefined;
    }
  };

  return createManagerFacade(getRootScope, 'apiFileManager', {
    getDoc(docId: any) {
      try {
        return docs()?.getDoc?.(docId);
      } catch {
        return undefined;
      }
    },
    saveDoc(doc: any) {
      try {
        return docs()?.saveDoc?.(doc);
      } catch {
        return undefined;
      }
    }
  }) as FilesService;
}

/** Build all nine P1 domain services (keyed by their Cordis token). */
export function createDomainServices(getRootScope: GetRootScope = defaultGetRootScope): Record<string, any> {
  return {
    [APP_STORAGE]: createStorageServiceProxy(),
    [APP_NETWORK]: createNetworkService(getRootScope),
    [APP_STATE]: createStateService(getRootScope),
    [APP_SETTINGS]: createSettingsService(getRootScope),
    [APP_ACCOUNT]: createAccountService(getRootScope),
    [APP_USERS]: createUsersService(getRootScope),
    [APP_CHATS]: createChatsService(getRootScope),
    [APP_MESSAGES]: createMessagesService(getRootScope),
    [APP_FILES]: createFilesService(getRootScope)
  };
}

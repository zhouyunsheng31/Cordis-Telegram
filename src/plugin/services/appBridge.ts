/*
 * Legacy app service bridge (`app-bridge`).
 *
 * P0 exposed all of tweb's globals as one big set of `app.*` / `tg.*` Cordis
 * services. In P1 the nine core domains (`app.storage`, `app.network`,
 * `app.state`, `app.settings`, `app.account`, `app.users`, `app.chats`,
 * `app.messages`, `app.files`) moved to their own provider plugins under
 * `plugins/services/*`; this plugin keeps the remaining legacy services and
 * `tg.*` aliases so existing consumers keep working.
 *
 * `createAppServices()` still returns the complete P0 set (legacy + domain) for
 * external callers and tests; `applyAppBridge()` only provides the legacy part
 * so it never collides with the domain providers.
 */

import type {Context} from 'cordis';
import type {BuiltinPlugin, GetRootScope} from '../types';
import {createDomainServices} from './domainServices';
import {
  createEventsFacade,
  createForwardProxy,
  createLangFacade,
  createManagerFacade,
  defaultGetRootScope,
  resolveManagers,
  resolveRoot
} from './serviceUtils';

/** Legacy tokens still provided by the `app-bridge` compatibility plugin. */
export const LEGACY_APP_SERVICE_TOKENS = [
  'app.rootScope',
  'app.managers',
  'app.peers',
  'app.events',
  'app.lang',
  'app.stickers',
  'app.notifications',
  'app.calls',
  'app.stories',
  'app.theme',
  'app.drafts',
  'tg.rootScope',
  'tg.managers',
  'tg.events',
  'tg.lang'
] as const;

/** Tokens migrated to dedicated provider plugins in P1. */
export const MIGRATED_APP_SERVICE_TOKENS = [
  'app.storage',
  'app.network',
  'app.state',
  'app.settings',
  'app.account',
  'app.users',
  'app.chats',
  'app.messages',
  'app.files'
] as const;

/** Build the legacy `app.*` / `tg.*` services. Exported for tests. */
export function createLegacyAppServices(getRootScope: GetRootScope = defaultGetRootScope): Record<string, any> {
  const rootScopeService = createForwardProxy(() => resolveRoot(getRootScope));
  const managersService = createForwardProxy(() => resolveManagers(getRootScope));

  const events = createEventsFacade(getRootScope);
  const lang = createLangFacade(getRootScope);

  return {
    'app.rootScope': rootScopeService,
    'app.managers': managersService,
    'app.peers': createManagerFacade(getRootScope, 'appPeersManager'),
    'app.events': events,
    'app.lang': lang,
    'app.stickers': createManagerFacade(getRootScope, 'appStickersManager'),
    'app.notifications': createManagerFacade(getRootScope, 'appNotificationsManager'),
    'app.calls': createManagerFacade(getRootScope, 'appCallsManager'),
    'app.stories': createManagerFacade(getRootScope, 'appStoriesManager'),
    'app.theme': createManagerFacade(getRootScope, 'appThemesManager'),
    'app.drafts': createManagerFacade(getRootScope, 'appDraftsManager'),
    // aliases with the shorter `tg.` namespace
    'tg.rootScope': rootScopeService,
    'tg.managers': managersService,
    'tg.events': events,
    'tg.lang': lang
  };
}

/**
 * Build all `app.*` / `tg.*` services (full P0 compatibility surface).
 * The domain services are the same objects the individual `svc.*` plugins
 * provide; unload/disable behaviour lives in those plugins, not here.
 */
export function createAppServices(getRootScope: GetRootScope = defaultGetRootScope): Record<string, any> {
  return {
    ...createLegacyAppServices(getRootScope),
    ...createDomainServices(getRootScope)
  };
}

/**
 * Cordis component: installs the legacy app services; unloading removes them.
 * Domain services (`app.messages` …) come from the `svc.*` provider plugins.
 */
export function applyAppBridge(ctx: Context, config: any = {}): void {
  const getRootScope: GetRootScope = config.getRootScope ?? defaultGetRootScope;
  const services = createLegacyAppServices(getRootScope);
  for(const [name, value] of Object.entries(services)) {
    (ctx as any).provide(name, value);
  }
}

export const appBridgePlugin: BuiltinPlugin = {
  manifest: {
    id: 'app-bridge',
    name: 'tweb App 兼容服务桥',
    version: '0.2.0',
    description: '保留旧 app.* / tg.* 别名（rootScope/managers/events/lang/peers/stickers/…）；核心领域已拆为 svc.* 服务插件。',
    order: 0,
    tags: ['core', 'bridge', 'app-service', 'legacy'],
    required: true,
    visibility: 'internal',
    provides: [...LEGACY_APP_SERVICE_TOKENS]
  },
  component: {
    name: 'app-bridge',
    apply: applyAppBridge
  }
};

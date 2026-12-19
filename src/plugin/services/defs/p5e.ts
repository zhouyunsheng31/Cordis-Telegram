/*
 * P5e (P5.5) kernel-gap and remaining-domain Service Definitions.
 *
 * Closes the blueprint gaps left after P5.1–P5.4: i18n langpack, theme core,
 * storage backends (IndexedDB / cache / runtime), worker bridge, telemetry,
 * stories viewer-state / albums / stealth, group calls, RTMP, premium,
 * stars balance, profiles and boosts. All are trusted Service Definition /
 * Provider / Consumer plugins following the P3a/P5a pattern.
 */

import type {ServiceVisibility} from '../../types';
import type {MaybePromise} from './common';

export type P5eDomainDefinition = {
  token: string;
  pluginId: string;
  inject: string[];
  methods: readonly string[];
  visibility: ServiceVisibility;
};

/* -------------------------------------------------------------------------- */
/* kernel gaps: i18n / theme / storage / worker / telemetry                    */
/* -------------------------------------------------------------------------- */

export const LANG_PACK = 'lang.pack' as const;
export interface LangPackService {
  getCurrentLangCode(): string;
  getCachedString(langCode: string, key: string): string | undefined;
  getLangPack(langCode: string, langPack?: string): MaybePromise<any>;
  getStrings(langCode: string, keys: string[]): MaybePromise<any>;
  getLanguages(langPack?: string): MaybePromise<any>;
  clearCache(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const THEME_CORE = 'theme.core' as const;
export interface ThemeCoreService {
  getThemes(force?: boolean): MaybePromise<any>;
  getCurrentThemeName(): string;
  isNight(): boolean;
  getCachedThemes(): any[] | undefined;
  getThemeName(theme: any): string;
  getWallPapers(force?: boolean): MaybePromise<any>;
  clearCache(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const STORAGE_INDEXEDDB = 'storage.indexeddb' as const;
export interface StorageIndexedDBService {
  get<T = any>(key: string): MaybePromise<T | undefined>;
  set(key: string, value: any, ttlMs?: number): MaybePromise<boolean>;
  delete(key: string): MaybePromise<boolean>;
  keys(): MaybePromise<string[]>;
  clear(): MaybePromise<boolean>;
  getBackend(): 'indexeddb' | 'memory';
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const STORAGE_CACHE = 'storage.cache' as const;
export interface StorageCacheService {
  put(key: string, value: any, ttlMs?: number): MaybePromise<boolean>;
  match<T = any>(key: string): MaybePromise<T | undefined>;
  delete(key: string): MaybePromise<boolean>;
  keys(): MaybePromise<string[]>;
  clear(): MaybePromise<boolean>;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const STORAGE_RUNTIME = 'storage.runtime' as const;
export interface StorageRuntimeService {
  get<T = any>(key: string, fallback?: T): T;
  set(key: string, value: any): boolean;
  remove(key: string): boolean;
  keys(): string[];
  clear(): boolean;
  exportState(): Record<string, any>;
  importState(state: Record<string, any>): number;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const WORKER_PORT = 'worker.port' as const;
export interface WorkerPortService {
  connect(endpoint: any, name?: string): boolean;
  disconnect(name?: string): boolean;
  request<T = any>(method: string, params?: any, options?: {timeoutMs?: number; target?: string}): Promise<T>;
  emit(method: string, params?: any, target?: string): boolean;
  registerHandler(method: string, handler: (params: any) => any): () => void;
  getConnected(): string[];
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const TELEMETRY_LOG = 'telemetry.log' as const;
export interface TelemetryService {
  log(level: string, message: string, data?: Record<string, any>): void;
  debug(message: string, data?: Record<string, any>): void;
  info(message: string, data?: Record<string, any>): void;
  warn(message: string, data?: Record<string, any>): void;
  error(message: string, data?: Record<string, any>): void;
  getEntries(limit?: number, level?: string): any[];
  clear(): void;
  inc(name: string, delta?: number): number;
  time(name: string): (extra?: Record<string, any>) => number;
  getMetrics(): Record<string, any>;
  subscribe(listener: (entry: any) => void): () => void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

/* -------------------------------------------------------------------------- */
/* stories / calls / rtmp / payments / users                                  */
/* -------------------------------------------------------------------------- */

export const STORIES_VIEWER = 'stories.viewer' as const;
export interface StoriesViewerService {
  open(peerId: any, storyIds: any[], initialIndex?: number, options?: Record<string, any>): any;
  getState(): Record<string, any>;
  next(): any;
  prev(): any;
  setIndex(index: number): any;
  setPaused(paused: boolean): any;
  setVolume(volume: number): number;
  setSpeed(speed: number): number;
  finish(): any;
  getHistory(limit?: number): any[];
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const STORIES_ALBUMS = 'stories.albums' as const;
export interface StoriesAlbumsService {
  listAlbums(peerId: any): any[];
  upsertAlbum(peerId: any, album: Record<string, any>): any;
  removeAlbum(peerId: any, albumId: any): boolean;
  addStory(peerId: any, albumId: any, storyId: any): boolean;
  removeStory(peerId: any, albumId: any, storyId: any): boolean;
  reorderStories(peerId: any, albumId: any, ids: any[]): any[];
  sortStories(ids: any[], cacheType?: string): any[];
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const STORIES_STEALTH = 'stories.stealth' as const;
export interface StoriesStealthService {
  enableCooldown(durationMs?: number): Record<string, any>;
  disable(): void;
  isActive(nowMs?: number): boolean;
  getState(nowMs?: number): Record<string, any>;
  getHistory(limit?: number): any[];
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const GROUP_CALLS = 'group.calls' as const;
export interface GroupCallsService {
  getGroupCall(id: any): any;
  getGroupCallFull(id: any, override?: boolean): MaybePromise<any>;
  getRunningGroupCall(chatId: any, id?: any): MaybePromise<any>;
  getActiveGroupCalls(force?: boolean): MaybePromise<any[]>;
  getCachedParticipants(groupCallId: any): any[];
  saveParticipant(groupCallId: any, participant: any): boolean;
  getCallInput(id: any): any;
  clearCache(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const CALL_RTMP = 'call.rtmp' as const;
export interface RtmpService {
  getShareUrl(chat: any): string;
  getChunkTime(scale: number): number;
  validateScale(scale: number): boolean;
  fetchStreamData(peerId: any, revoke?: boolean): MaybePromise<any>;
  getRtmpState(call: any, overwrite?: boolean): MaybePromise<any>;
  startRecording(call: any, params: Record<string, any>): MaybePromise<any>;
  stopRecording(call: any): MaybePromise<any>;
  clearCache(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const PAY_PREMIUM = 'pay.premium' as const;
export interface PremiumService {
  getPremiumPromo(force?: boolean): MaybePromise<any>;
  getGiftCodeOptions(peerId?: any, force?: boolean): MaybePromise<any>;
  isPremium(): boolean;
  getCachedPromo(): any | undefined;
  clearCache(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const STARS_BALANCE = 'stars.balance' as const;
export interface StarsBalanceService {
  getBalance(currency?: string): number;
  getBalances(): Record<string, number>;
  updateBalance(amount: number, source?: string): number;
  applyDelta(delta: number, reason?: string, currency?: string): number;
  getHistory(limit?: number): any[];
  clearHistory(): boolean;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const USER_PROFILES = 'user.profiles' as const;
export interface ProfilesService {
  getUserFull(peerId: any, force?: boolean): MaybePromise<any>;
  getChatFull(peerId: any, force?: boolean): MaybePromise<any>;
  getCachedUserFull(peerId: any): any | undefined;
  getCachedChatFull(peerId: any): any | undefined;
  invalidate(peerId: any): boolean;
  clearCache(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const BOOST_CORE = 'boost.core' as const;
export interface BoostsService {
  getStatus(peerId: any, force?: boolean): MaybePromise<any>;
  getList(peerId: any, options?: Record<string, any>): MaybePromise<any>;
  getMyBoosts(force?: boolean): MaybePromise<any>;
  summarizeStatus(status: any): Record<string, any>;
  clearCache(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const P5E_DOMAIN_DEFINITIONS: P5eDomainDefinition[] = [
  {
    token: LANG_PACK,
    pluginId: 'svc.langpack',
    visibility: 'trusted',
    inject: ['app.settings', 'app.storage'],
    methods: ['getCurrentLangCode', 'getCachedString', 'getLangPack', 'getStrings', 'getLanguages', 'clearCache', 'getStats', 'isAvailable']
  },
  {
    token: THEME_CORE,
    pluginId: 'svc.themes',
    visibility: 'trusted',
    inject: ['app.settings', 'app.storage'],
    methods: ['getThemes', 'getCurrentThemeName', 'isNight', 'getCachedThemes', 'getThemeName', 'getWallPapers', 'clearCache', 'getStats', 'isAvailable']
  },
  {
    token: STORAGE_INDEXEDDB,
    pluginId: 'svc.storage-indexeddb',
    visibility: 'trusted',
    inject: [],
    methods: ['get', 'set', 'delete', 'keys', 'clear', 'getBackend', 'getStats', 'isAvailable']
  },
  {
    token: STORAGE_CACHE,
    pluginId: 'svc.storage-cache',
    visibility: 'trusted',
    inject: [],
    methods: ['put', 'match', 'delete', 'keys', 'clear', 'getStats', 'isAvailable']
  },
  {
    token: STORAGE_RUNTIME,
    pluginId: 'svc.storage-runtime',
    visibility: 'trusted',
    inject: ['app.storage'],
    methods: ['get', 'set', 'remove', 'keys', 'clear', 'exportState', 'importState', 'getStats', 'isAvailable']
  },
  {
    token: WORKER_PORT,
    pluginId: 'svc.worker-port',
    visibility: 'trusted',
    inject: [],
    methods: ['connect', 'disconnect', 'request', 'emit', 'registerHandler', 'getConnected', 'getStats', 'isAvailable']
  },
  {
    token: TELEMETRY_LOG,
    pluginId: 'svc.telemetry',
    visibility: 'trusted',
    inject: [],
    methods: ['log', 'debug', 'info', 'warn', 'error', 'getEntries', 'clear', 'inc', 'time', 'getMetrics', 'subscribe', 'getStats', 'isAvailable']
  },
  {
    token: STORIES_VIEWER,
    pluginId: 'svc.stories-viewer',
    visibility: 'trusted',
    inject: ['app.storage', 'app.users'],
    methods: ['open', 'getState', 'next', 'prev', 'setIndex', 'setPaused', 'setVolume', 'setSpeed', 'finish', 'getHistory', 'getStats', 'isAvailable']
  },
  {
    token: STORIES_ALBUMS,
    pluginId: 'svc.stories-albums',
    visibility: 'trusted',
    inject: ['app.storage', 'app.users'],
    methods: ['listAlbums', 'upsertAlbum', 'removeAlbum', 'addStory', 'removeStory', 'reorderStories', 'sortStories', 'getStats', 'isAvailable']
  },
  {
    token: STORIES_STEALTH,
    pluginId: 'svc.stories-stealth',
    visibility: 'trusted',
    inject: ['app.storage'],
    methods: ['enableCooldown', 'disable', 'isActive', 'getState', 'getHistory', 'getStats', 'isAvailable']
  },
  {
    token: GROUP_CALLS,
    pluginId: 'svc.group-calls',
    visibility: 'trusted',
    inject: ['app.users', 'app.chats'],
    methods: ['getGroupCall', 'getGroupCallFull', 'getRunningGroupCall', 'getActiveGroupCalls', 'getCachedParticipants', 'saveParticipant', 'getCallInput', 'clearCache', 'getStats', 'isAvailable']
  },
  {
    token: CALL_RTMP,
    pluginId: 'svc.rtmp',
    visibility: 'trusted',
    inject: ['app.chats'],
    methods: ['getShareUrl', 'getChunkTime', 'validateScale', 'fetchStreamData', 'getRtmpState', 'startRecording', 'stopRecording', 'clearCache', 'getStats', 'isAvailable']
  },
  {
    token: PAY_PREMIUM,
    pluginId: 'svc.premium',
    visibility: 'trusted',
    inject: ['app.settings', 'app.storage'],
    methods: ['getPremiumPromo', 'getGiftCodeOptions', 'isPremium', 'getCachedPromo', 'clearCache', 'getStats', 'isAvailable']
  },
  {
    token: STARS_BALANCE,
    pluginId: 'svc.stars-balance',
    visibility: 'trusted',
    inject: ['app.storage'],
    methods: ['getBalance', 'getBalances', 'updateBalance', 'applyDelta', 'getHistory', 'clearHistory', 'getStats', 'isAvailable']
  },
  {
    token: USER_PROFILES,
    pluginId: 'svc.profiles',
    visibility: 'trusted',
    inject: ['app.users', 'app.chats'],
    methods: ['getUserFull', 'getChatFull', 'getCachedUserFull', 'getCachedChatFull', 'invalidate', 'clearCache', 'getStats', 'isAvailable']
  },
  {
    token: BOOST_CORE,
    pluginId: 'svc.boosts',
    visibility: 'trusted',
    inject: ['app.chats'],
    methods: ['getStatus', 'getList', 'getMyBoosts', 'summarizeStatus', 'clearCache', 'getStats', 'isAvailable']
  }
];

export const P5E_DOMAIN_TOKENS: string[] = P5E_DOMAIN_DEFINITIONS.map((definition) => definition.token);
export const P5E_DOMAIN_SERVICE_PLUGIN_IDS: string[] = P5E_DOMAIN_DEFINITIONS.map((definition) => definition.pluginId);

declare module 'cordis' {
  interface Context {
    'lang.pack': LangPackService;
    'theme.core': ThemeCoreService;
    'storage.indexeddb': StorageIndexedDBService;
    'storage.cache': StorageCacheService;
    'storage.runtime': StorageRuntimeService;
    'worker.port': WorkerPortService;
    'telemetry.log': TelemetryService;
    'stories.viewer': StoriesViewerService;
    'stories.albums': StoriesAlbumsService;
    'stories.stealth': StoriesStealthService;
    'group.calls': GroupCallsService;
    'call.rtmp': RtmpService;
    'pay.premium': PremiumService;
    'stars.balance': StarsBalanceService;
    'user.profiles': ProfilesService;
    'boost.core': BoostsService;
  }
}

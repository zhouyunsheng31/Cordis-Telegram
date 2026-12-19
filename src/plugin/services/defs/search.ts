/*
 * Service Definition: global search (`search.global`).
 *
 * P3a domain service over `app.messages` / `app.chats` / `app.users` plus
 * `app.storage`. Adds query classification, search type resolution through
 * tweb's getSearchType helper, fan-out with partial failure degradation,
 * TTL result cache and persisted search history.
 */

import type {MaybePromise} from './common';

export const SEARCH_GLOBAL = 'search.global' as const;

export interface SearchGlobalService {
  normalizeQuery(raw: string): string;
  classifyQuery(raw: string): Record<string, any>;
  resolveSearchType(options: Record<string, any>): 'cached' | 'uncached' | undefined;
  search(query: string, options?: Record<string, any>): MaybePromise<Record<string, any>>;
  getHistory(): string[];
  clearHistory(): boolean;
  getStats(): Record<string, any>;
  invalidate(query?: string): boolean;
  getManager(): any;
  isAvailable(): boolean;
}

export const searchServiceDefinition = {
  token: SEARCH_GLOBAL,
  pluginId: 'svc.search',
  visibility: 'trusted' as const,
  inject: ['app.messages', 'app.chats', 'app.users', 'app.storage'] as string[],
  methods: [
    'normalizeQuery', 'classifyQuery', 'resolveSearchType', 'search',
    'getHistory', 'clearHistory', 'getStats', 'invalidate', 'getManager', 'isAvailable'
  ] as const
};

declare module 'cordis' {
  interface Context {
    'search.global': SearchGlobalService;
  }
}

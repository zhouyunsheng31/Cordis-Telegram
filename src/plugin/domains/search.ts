/*
 * P3a domain service: global search (`search.global`, plugin `svc.search`).
 *
 * Fans a normalized query out to messages/contacts/username scopes through
 * the injected `app.messages` / `app.chats` / `app.users` services (falling
 * back to rootScope managers when called standalone). Query classification
 * determines the default scopes; search type (cached/uncached) is resolved
 * through tweb's getSearchType helper; per-scope failures are isolated and
 * reported as `degraded` without failing the whole search.
 */

import getSearchType from '@appManagers/utils/messages/getSearchType';
import type {SearchGlobalService} from '../services/defs/search';
import {
  createInFlightMap,
  getLocalStorageApi,
  getManager,
  LruTtlCache,
  readPersistedList,
  resolveServiceOrManager,
  safeEmit,
  toBoolean,
  toStringArray,
  toInt,
  writePersistedList,
  type DomainDeps
} from './shared';

export const SEARCH_HISTORY_STORAGE_KEY = 'tweb.domain.search.history';

export type SearchScope = 'messages' | 'contacts' | 'username';
const ALL_SCOPES: SearchScope[] = ['messages', 'contacts', 'username'];

export type SearchConfig = {
  maxHistory: number;
  maxResults: number;
  maxCacheEntries: number;
  cacheTtlMs: number;
  cacheResults: boolean;
  minQueryLength: number;
  scopes: SearchScope[];
  historyKey: string;
};

function normalizeScopes(value: any, fallback: SearchScope[]): SearchScope[] {
  const list = toStringArray(value);
  if(!list) return fallback;
  const result = list.filter((scope): scope is SearchScope => (ALL_SCOPES as string[]).includes(scope));
  return result.length ? result : fallback;
}

export function normalizeSearchConfig(config: Record<string, any> = {}): SearchConfig {
  return {
    maxHistory: toInt(config.maxHistory, 10, 0, 100),
    maxResults: toInt(config.maxResults, 20, 1, 200),
    maxCacheEntries: toInt(config.maxCacheEntries, 32, 0, 512),
    cacheTtlMs: toInt(config.cacheTtlMs, 30 * 1000, 0, 60 * 60 * 1000),
    cacheResults: toBoolean(config.cacheResults, true),
    minQueryLength: toInt(config.minQueryLength, 1, 1, 16),
    scopes: normalizeScopes(config.scopes, ['messages', 'contacts', 'username']),
    historyKey: typeof config.historyKey === 'string' && config.historyKey ? config.historyKey : SEARCH_HISTORY_STORAGE_KEY
  };
}

export type ParsedSearchQuery = {
  raw: string;
  query: string;
  kind: 'text' | 'hashtag' | 'username' | 'phone' | 'invite' | 'story';
  value: string;
  scope?: SearchScope;
};

export function normalizeSearchQuery(raw: any): string {
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 128);
}

export function classifySearchQuery(raw: any): ParsedSearchQuery {
  const normalized = normalizeSearchQuery(raw);
  const result: ParsedSearchQuery = {raw: String(raw ?? ''), query: normalized, kind: 'text', value: normalized};
  if(!normalized) return result;

  const hashtag = normalized.match(/^#([^\s#]+)/);
  if(hashtag) {
    result.kind = 'hashtag';
    result.value = hashtag[1];
    result.scope = 'messages';
    return result;
  }

  const link = normalized.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([^\s/?#]+)(\/.*)?$/i);
  if(link) {
    const [, first, rest = ''] = link;
    if(/^\+/.test(first) || /^joinchat$/i.test(first)) {
      result.kind = 'invite';
      result.value = first;
      result.scope = 'contacts';
      return result;
    }
    if(/^s$/i.test(first) && rest) {
      result.kind = 'story';
      result.value = rest.replace(/^\//, '');
      result.scope = 'messages';
      return result;
    }
    result.kind = 'username';
    result.value = first.replace(/^@/, '').toLowerCase();
    result.scope = 'username';
    return result;
  }

  const mention = normalized.match(/^@([A-Za-z0-9_]{3,32})$/);
  if(mention) {
    result.kind = 'username';
    result.value = mention[1].toLowerCase();
    result.scope = 'username';
    return result;
  }

  if(/^\+?[\d\s\-()]{5,}$/.test(normalized) && /\d/.test(normalized)) {
    const digits = normalized.replace(/[\s\-()]/g, '');
    result.kind = 'phone';
    result.value = digits.startsWith('+') ? digits : '+' + digits;
    result.scope = 'contacts';
    return result;
  }

  return result;
}

export type SearchDeps = DomainDeps & {
  messages?: any;
  chats?: any;
  users?: any;
};

function scopeErrorMessage(error: any): string {
  return error instanceof Error ? error.message : String(error);
}

function unwrapHistoryResult(raw: any): {list: any[]; count?: number} {
  if(Array.isArray(raw)) return {list: raw};
  if(raw && typeof raw === 'object') {
    if(Array.isArray(raw.history)) return {list: raw.history, count: typeof raw.count === 'number' ? raw.count : undefined};
    if(Array.isArray(raw.messages)) return {list: raw.messages, count: typeof raw.count === 'number' ? raw.count : undefined};
  }
  return {list: []};
}

export function createSearchDomain(deps: SearchDeps): SearchGlobalService & {dispose(): void} {
  const config = normalizeSearchConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.maxCacheEntries, config.cacheTtlMs, now);
  const inFlight = createInFlightMap<any>();
  const storageApi = getLocalStorageApi(deps.storage);
  let history: string[] = [];
  let historyLoaded = false;
  let searches = 0;
  let errors = 0;
  let lastError: string | undefined;
  let lastSearch: {query: string; count: number; degraded: boolean} | undefined;

  const getMessages = () => resolveServiceOrManager(deps.messages, deps.getRootScope, 'appMessagesManager');
  const getChats = () => resolveServiceOrManager(deps.chats, deps.getRootScope, 'appChatsManager');
  const getUsers = () => resolveServiceOrManager(deps.users, deps.getRootScope, 'appUsersManager');

  const loadHistory = () => {
    if(historyLoaded) return;
    historyLoaded = true;
    history = readPersistedList<string>(storageApi, config.historyKey, config.maxHistory)
    .filter((entry) => typeof entry === 'string')
    .map((entry) => normalizeSearchQuery(entry))
    .filter(Boolean);
  };

  const saveHistory = () => {
    writePersistedList(storageApi, config.historyKey, history, config.maxHistory);
  };

  const recordHistory = (query: string) => {
    if(config.maxHistory <= 0) return;
    loadHistory();
    const normalized = normalizeSearchQuery(query);
    if(!normalized) return;
    history = [normalized, ...history.filter((entry) => entry !== normalized)].slice(0, config.maxHistory);
    saveHistory();
  };

  const resolveSearchType = (options: Record<string, any> = {}) => {
    try {
      return getSearchType(options as any);
    } catch {
      // local fallback mirroring getSearchType for malformed inputs
      const isSearch = !!(options.inputFilter || options.savedReaction || options.query || options.isPublicHashtag);
      if(!isSearch) return undefined;
      if(options.isCacheableSearch) return 'cached';
      return options.query || !options.peerId || options.fromPeerId || options.minDate || options.maxDate ? 'uncached' : 'cached';
    }
  };

  const runMessagesScope = async (parsed: ParsedSearchQuery, options: Record<string, any>, limit: number) => {
    const manager = getMessages();
    if(!manager || typeof manager.getHistory !== 'function') {
      throw new Error('messages service unavailable');
    }
    const queryText = parsed.kind === 'hashtag' ? `#${parsed.value}` :
      parsed.kind === 'username' ? `@${parsed.value}` : parsed.query;
    const historyOptions: Record<string, any> = {
      ...(options.messageOptions || {}),
      query: queryText,
      limit,
      ...(options.peerId !== undefined ? {peerId: options.peerId} : {}),
      ...(options.threadId !== undefined ? {threadId: options.threadId} : {}),
      ...(options.inputFilter !== undefined ? {inputFilter: options.inputFilter} : {})
    };
    historyOptions.searchType = options.searchType ?? resolveSearchType(historyOptions);
    const raw = await manager.getHistory(historyOptions);
    const {list, count} = unwrapHistoryResult(raw);
    const items = list.slice(0, limit).map((message: any) => ({
      scope: 'messages',
      key: `msg:${message?.peerId ?? options.peerId ?? ''}:${message?.mid ?? message?.id ?? ''}`,
      peerId: message?.peerId ?? options.peerId,
      mid: message?.mid ?? message?.id,
      raw: message
    }));
    return {scope: 'messages' as const, items, count: count ?? items.length};
  };

  const runContactsScope = async (parsed: ParsedSearchQuery, limit: number) => {
    const users = getUsers();
    if(!users) throw new Error('users service unavailable');
    let ids: any[] | undefined;
    if(typeof users.getContacts === 'function') {
      const result = await users.getContacts(parsed.query, false, 'name');
      if(Array.isArray(result)) ids = result;
    }
    if(!ids && typeof users.searchContacts === 'function') {
      const result = await users.searchContacts(parsed.query, limit);
      if(Array.isArray(result)) ids = result;
      else if(result && typeof result === 'object') {
        ids = [...(result.my_results || []), ...(result.results || [])];
      }
    }
    if(!ids) ids = [];
    const unique: any[] = [];
    for(const id of ids) {
      if(!unique.some((entry) => String(entry) === String(id))) unique.push(id);
    }
    const capped = unique.slice(0, limit);
    let resolved: any[] | undefined;
    if(capped.length && typeof users.getUsers === 'function') {
      const value = await users.getUsers(capped);
      if(Array.isArray(value)) resolved = value;
    }
    const chats = getChats();
    const items = capped.map((id, index) => {
      const isChat = parsed.kind === 'phone' ? false : !!(chats && typeof chats.hasChat === 'function' && chats.hasChat(id));
      return {
        scope: 'contacts' as const,
        key: `contact:${isChat ? 'chat' : 'user'}:${id}`,
        peerId: id,
        id,
        entityType: isChat ? 'chat' : 'user',
        raw: resolved?.[index] ?? {id}
      };
    });
    return {scope: 'contacts' as const, items, count: items.length};
  };

  const runUsernameScope = async (parsed: ParsedSearchQuery) => {
    const users = getUsers();
    if(!users || typeof users.resolveUsername !== 'function') {
      throw new Error('users service unavailable');
    }
    const user = await users.resolveUsername(parsed.value);
    if(!user) return {scope: 'username' as const, items: [], count: 0};
    const id = user.id ?? user.userId ?? parsed.value;
    return {
      scope: 'username' as const,
      items: [{
        scope: 'username' as const,
        key: `username:${parsed.value}`,
        peerId: id,
        id,
        raw: user
      }],
      count: 1
    };
  };

  const selectScopes = (parsed: ParsedSearchQuery, options: Record<string, any>): SearchScope[] => {
    const explicit = options.scopes !== undefined ? normalizeScopes(options.scopes, config.scopes) : undefined;
    if(explicit) return explicit;
    if(parsed.scope === 'messages') return ['messages'];
    if(parsed.scope === 'username') return ['username'];
    if(parsed.scope === 'contacts') return ['contacts'];
    return config.scopes;
  };

  const cacheKeyFor = (query: string, scopes: SearchScope[], options: Record<string, any>) => {
    return [
      query,
      scopes.join(','),
      options.peerId ?? '',
      options.threadId ?? '',
      options.limit ?? config.maxResults,
      options.inputFilter?._ ?? '',
      options.searchType ?? ''
    ].join('|');
  };

  const search = async (rawQuery: string, options: Record<string, any> = {}) => {
    searches++;
    const startedAt = now();
    const parsed = classifySearchQuery(rawQuery);
    const query = parsed.query;
    const minLength = config.minQueryLength;
    if(!query || query.length < minLength) {
      return {
        query,
        parsed,
        scopes: [],
        items: [],
        counts: {},
        degraded: false,
        errors: {},
        cached: false,
        tookMs: now() - startedAt
      };
    }

    const limit = toInt(options.limit, config.maxResults, 1, 200);
    const scopes = selectScopes(parsed, options);
    const cacheKey = cacheKeyFor(query, scopes, {...options, limit});
    if(config.cacheResults && options.useCache !== false) {
      const cached = cache.get(cacheKey);
      if(cached) {
        return {...cached, cached: true, tookMs: now() - startedAt};
      }
    }
    if(inFlight.has(cacheKey)) return inFlight.get(cacheKey);

    const task = (async () => {
      const results = await Promise.allSettled(scopes.map(async (scope) => {
        if(scope === 'messages') return runMessagesScope(parsed, options, limit);
        if(scope === 'contacts') return runContactsScope(parsed, limit);
        return runUsernameScope(parsed);
      }));

      const items: any[] = [];
      const counts: Record<string, number> = {};
      const scopeErrors: Record<string, string> = {};
      let degraded = false;
      results.forEach((result, index) => {
        const scope = scopes[index];
        if(result.status === 'fulfilled') {
          counts[scope] = result.value.count;
          for(const item of result.value.items) {
            if(items.length >= limit) break;
            const key = item.key;
            if(key && items.some((existing) => existing.key === key)) continue;
            items.push(item);
          }
        } else {
          degraded = true;
          errors++;
          const message = scopeErrorMessage(result.reason);
          lastError = message;
          scopeErrors[scope] = message;
        }
      });

      const result = {
        query,
        parsed,
        scopes,
        items: items.slice(0, limit),
        counts,
        degraded,
        errors: scopeErrors,
        cached: false,
        tookMs: now() - startedAt
      };
      if(config.cacheResults && options.noCache !== true) cache.set(cacheKey, result);
      recordHistory(query);
      lastSearch = {query, count: result.items.length, degraded};
      safeEmit(deps.emit, 'session/search-performed', {
        query,
        kind: parsed.kind,
        scopes,
        resultCount: result.items.length,
        degraded
      });
      return result;
    })().finally(() => {
      if(inFlight.get(cacheKey) === task) inFlight.delete(cacheKey);
    });

    inFlight.set(cacheKey, task);
    return task;
  };

  const service: SearchGlobalService & {dispose(): void} = {
    normalizeQuery: normalizeSearchQuery,
    classifyQuery: classifySearchQuery,
    resolveSearchType,
    search,
    getHistory() {
      loadHistory();
      return [...history];
    },
    clearHistory() {
      history = [];
      historyLoaded = true;
      const removed = storageApi.remove(config.historyKey);
      storageApi.setJSON(config.historyKey, []);
      return removed || true;
    },
    getStats() {
      loadHistory();
      return {
        ...cache.stats(),
        historyCount: history.length,
        searches,
        errors,
        lastError,
        lastSearch: lastSearch ? {...lastSearch} : undefined,
        scopes: [...config.scopes],
        minQueryLength: config.minQueryLength,
        maxResults: config.maxResults,
        cacheResults: config.cacheResults,
        inFlight: inFlight.size
      };
    },
    invalidate(query?: string) {
      if(query === undefined) {
        const had = cache.size > 0;
        cache.clear();
        return had;
      }
      const normalized = normalizeSearchQuery(query);
      let removed = false;
      for(const key of cache.keys()) {
        if(key.startsWith(`${normalized}|`)) {
          cache.delete(key);
          removed = true;
        }
      }
      return removed;
    },
    getManager() {
      return getMessages();
    },
    isAvailable() {
      return !!getMessages() || !!getUsers();
    },
    dispose() {
      cache.clear();
      inFlight.clear();
    }
  };

  return service;
}

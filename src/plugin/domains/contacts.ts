/*
 * P3a domain service: contacts (`user.contacts`, plugin `svc.contacts`).
 *
 * Over `appUsersManager`:
 *  - parses contact identifiers (@username, t.me link, phone number, text);
 *  - resolves usernames/phones through the users service with a TTL cache
 *    and in-flight deduplication;
 *  - searches contacts/peers and resolves the returned ids to users;
 *  - keeps a persisted recent-contacts list and exposes contact queries.
 */

import type {ContactsService} from '../services/defs/contacts';
import {
  createInFlightMap,
  getLocalStorageApi,
  getManager,
  LruTtlCache,
  readPersistedList,
  safeCall,
  safeEmit,
  toInt,
  writePersistedList,
  type DomainDeps
} from './shared';

export const CONTACTS_RECENT_STORAGE_KEY = 'tweb.domain.contacts.recent';

export type ContactsConfig = {
  cacheTtlMs: number;
  maxCacheEntries: number;
  recentLimit: number;
  maxResults: number;
  recentKey: string;
};

export function normalizeContactsConfig(config: Record<string, any> = {}): ContactsConfig {
  return {
    cacheTtlMs: toInt(config.cacheTtlMs, 60 * 1000, 0, 24 * 60 * 60 * 1000),
    maxCacheEntries: toInt(config.maxCacheEntries, 100, 0, 1000),
    recentLimit: toInt(config.recentLimit, 12, 0, 100),
    maxResults: toInt(config.maxResults, 20, 1, 100),
    recentKey: typeof config.recentKey === 'string' && config.recentKey ? config.recentKey : CONTACTS_RECENT_STORAGE_KEY
  };
}

export type ParsedContactQuery = {
  raw: string;
  query: string;
  kind: 'empty' | 'username' | 'phone' | 'invite' | 'text';
  value: string;
  username?: string;
  phone?: string;
};

export function parseContactQuery(raw: any): ParsedContactQuery {
  const rawText = String(raw ?? '');
  const trimmed = rawText.trim();
  const result: ParsedContactQuery = {raw: rawText, query: trimmed, kind: 'empty', value: trimmed};
  if(!trimmed) return result;

  const link = trimmed.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([^\s/?#]+)\/?$/i);
  if(link) {
    const target = link[1];
    if(target.startsWith('+') || /^joinchat$/i.test(target)) {
      result.kind = 'invite';
      result.value = target;
      return result;
    }
    const username = target.replace(/^@/, '').toLowerCase();
    if(/^[a-z0-9_]{3,32}$/.test(username)) {
      result.kind = 'username';
      result.value = username;
      result.username = username;
      return result;
    }
  }

  const mention = trimmed.match(/^@([A-Za-z0-9_]{3,32})$/);
  if(mention) {
    const username = mention[1].toLowerCase();
    result.kind = 'username';
    result.value = username;
    result.username = username;
    return result;
  }

  if(/^\+?[\d\s\-()]{5,}$/.test(trimmed) && /\d/.test(trimmed)) {
    const digits = trimmed.replace(/[\s\-()]/g, '');
    const phone = digits.startsWith('+') ? digits : '+' + digits;
    result.kind = 'phone';
    result.value = phone;
    result.phone = phone;
    return result;
  }

  result.kind = 'text';
  return result;
}

function displayName(user: any): string | undefined {
  if(!user || typeof user !== 'object') return undefined;
  const parts = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return parts || user.username || user.name || undefined;
}

export function createContactsDomain(deps: DomainDeps): ContactsService & {dispose(): void} {
  const config = normalizeContactsConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.maxCacheEntries, config.cacheTtlMs, now);
  const inFlight = createInFlightMap<any>();
  const storageApi = getLocalStorageApi(deps.storage);
  let recent: any[] = [];
  let recentLoaded = false;
  let resolves = 0;
  let searches = 0;
  let errors = 0;
  let lastError: string | undefined;

  const getUsers = () => getManager(deps.getRootScope, 'appUsersManager');

  const loadRecent = () => {
    if(recentLoaded) return;
    recentLoaded = true;
    if(config.recentLimit <= 0) return;
    recent = readPersistedList<any>(storageApi, config.recentKey, config.recentLimit)
    .filter((entry) => entry && typeof entry === 'object' && (entry.identifier !== undefined || entry.userId !== undefined))
    .slice(0, config.recentLimit);
  };

  const saveRecent = () => {
    writePersistedList(storageApi, config.recentKey, recent, config.recentLimit);
  };

  const recentIdentity = (entry: any): string => {
    if(entry.identifier !== undefined) return `id:${String(entry.identifier).toLowerCase()}`;
    return `user:${String(entry.userId)}`;
  };

  const recordRecent = (entry: any) => {
    if(config.recentLimit <= 0) return false;
    loadRecent();
    const normalized = typeof entry === 'string' ? {identifier: entry, kind: parseContactQuery(entry).kind} : {...entry};
    if(normalized.identifier === undefined && normalized.userId === undefined) return false;
    const identity = recentIdentity(normalized);
    recent = [
      {
        ...normalized,
        at: typeof normalized.at === 'number' ? normalized.at : now()
      },
      ...recent.filter((item) => recentIdentity(item) !== identity)
    ].slice(0, config.recentLimit);
    saveRecent();
    return true;
  };

  const resolve = async (raw: string, options: Record<string, any> = {}) => {
    resolves++;
    const parsed = parseContactQuery(raw);
    if(parsed.kind !== 'username' && parsed.kind !== 'phone') return undefined;
    const key = `resolve:${parsed.kind}:${parsed.value}`;
    if(options.useCache !== false) {
      const cached = cache.get(key);
      if(cached !== undefined) return cached;
    }
    if(inFlight.has(key)) return inFlight.get(key);
    const users = getUsers();
    if(!users) return undefined;
    const task = (async () => {
      try {
        let result: any;
        if(parsed.kind === 'username' && typeof users.resolveUsername === 'function') {
          result = await users.resolveUsername(parsed.value);
        } else if(parsed.kind === 'phone' && typeof users.resolvePhone === 'function') {
          result = await users.resolvePhone(parsed.phone);
        }
        if(result !== undefined && result !== null) {
          cache.set(key, result);
          const userId = result.id ?? result.userId;
          if(userId !== undefined) cache.set(`user:${userId}`, result);
          recordRecent({
            identifier: parsed.kind === 'username' ? '@' + parsed.value : parsed.value,
            kind: parsed.kind,
            userId,
            name: displayName(result)
          });
          safeEmit(deps.emit, 'session/contact-resolved', {
            kind: parsed.kind,
            identifier: parsed.value,
            userId
          });
        }
        return result;
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
        return undefined;
      } finally {
        inFlight.delete(key);
      }
    })();
    inFlight.set(key, task);
    return task;
  };

  const getContact = async (userId: any) => {
    if(userId === undefined || userId === null) return undefined;
    const key = `user:${userId}`;
    const cached = cache.get(key);
    if(cached !== undefined) return cached;
    const users = getUsers();
    if(!users || typeof users.getUser !== 'function') return undefined;
    try {
      const result = await users.getUser(userId);
      if(result !== undefined && result !== null) cache.set(key, result);
      return result;
    } catch(error) {
      errors++;
      lastError = error instanceof Error ? error.message : String(error);
      return undefined;
    }
  };

  const searchContacts = async (query: string, options: Record<string, any> = {}) => {
    searches++;
    const parsed = parseContactQuery(query);
    const limit = toInt(options.limit, config.maxResults, 1, 100);
    const result: Record<string, any> = {
      query: parsed.query,
      parsed,
      ids: [],
      users: [],
      count: 0,
      degraded: false
    };
    if(!parsed.query) return result;
    const users = getUsers();
    if(!users) {
      errors++;
      lastError = 'users service unavailable';
      return {...result, degraded: true, error: lastError};
    }
    try {
      let ids: any[] | undefined;
      if(typeof users.getContacts === 'function') {
        const value = await users.getContacts(
          parsed.query,
          !!options.includeSaved,
          options.sortBy ?? 'name'
        );
        if(Array.isArray(value)) ids = value;
      }
      if((!ids || !ids.length) && typeof users.searchContacts === 'function') {
        if(parsed.kind === 'username' || parsed.kind === 'phone') {
          const resolved = await resolve(parsed.query);
          const id = resolved?.id ?? resolved?.userId;
          ids = id !== undefined ? [id] : [];
        } else {
          const value = await users.searchContacts(parsed.query, limit, options.filter);
          if(Array.isArray(value)) ids = value;
          else if(value && typeof value === 'object') {
            ids = [...(value.my_results || []), ...(value.results || [])];
          }
        }
      }
      if(!ids) ids = [];
      const unique: any[] = [];
      for(const id of ids) {
        if(!unique.some((entry) => String(entry) === String(id))) unique.push(id);
      }
      const capped = unique.slice(0, limit);
      let resolvedUsers: any[] = [];
      if(capped.length && typeof users.getUsers === 'function') {
        const value = await users.getUsers(capped);
        if(Array.isArray(value)) resolvedUsers = value;
      }
      if(!resolvedUsers.length && capped.length) {
        resolvedUsers = capped.map((id) => cache.peek(`user:${id}`) ?? {id});
      }
      result.ids = capped;
      result.users = resolvedUsers;
      result.count = capped.length;
      return result;
    } catch(error) {
      errors++;
      lastError = error instanceof Error ? error.message : String(error);
      return {...result, degraded: true, error: lastError};
    }
  };

  const service: ContactsService & {dispose(): void} = {
    parseQuery: parseContactQuery,
    resolve,
    getContact,
    searchContacts,
    getRecent(limit?: number) {
      loadRecent();
      const max = typeof limit === 'number' ? Math.max(0, Math.floor(limit)) : recent.length;
      return recent.slice(0, max).map((entry) => ({...entry}));
    },
    recordRecent,
    clearRecent() {
      recent = [];
      recentLoaded = true;
      storageApi.remove(config.recentKey);
      return true;
    },
    async addContact(user: any) {
      const users = getUsers();
      if(!users || typeof users.addContact !== 'function') return undefined;
      try {
        const result = await users.addContact(user);
        cache.clear();
        return result;
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
        return undefined;
      }
    },
    isContact(userId: any) {
      const users = getUsers();
      if(!users || typeof users.isContact !== 'function') return false;
      try {
        return !!safeCall(users, 'isContact', [userId]);
      } catch {
        return false;
      }
    },
    getStats() {
      loadRecent();
      return {
        ...cache.stats(),
        recentCount: recent.length,
        resolves,
        searches,
        errors,
        lastError,
        recentLimit: config.recentLimit,
        maxResults: config.maxResults,
        inFlight: inFlight.size,
        available: !!getUsers()
      };
    },
    clearCache() {
      cache.clear();
    },
    getManager() {
      return getUsers();
    },
    isAvailable() {
      return !!getUsers();
    },
    dispose() {
      cache.clear();
      inFlight.clear();
      saveRecent();
    }
  };

  return service;
}

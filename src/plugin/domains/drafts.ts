/*
 * P3a domain service: drafts (`msg.drafts`, plugin `svc.drafts`).
 *
 * Over `appDraftsManager` + draftsAreEqual:
 *  - local draft cache keyed by peer/thread with change detection so
 *    identical edits never call the manager twice;
 *  - text length cap and max-draft eviction;
 *  - debounced auto-save flush into appDraftsManager (syncDraft / setDraft),
 *    with explicit flush() for tests and before unload;
 *  - persistence through app.storage so drafts survive reloads even while
 *    the manager is unavailable (local-only degradation).
 */

import draftsAreEqual from '@appManagers/utils/drafts/draftsAreEqual';
import type {DraftsService} from '../services/defs/drafts';
import {
  getLocalStorageApi,
  getManager,
  safeEmit,
  safeCall,
  toBoolean,
  toInt,
  type DomainDeps
} from './shared';

export const DRAFTS_STORAGE_KEY = 'tweb.domain.drafts';

export type DraftsConfig = {
  autoSave: boolean;
  autoSaveDelayMs: number;
  persist: boolean;
  storageKey: string;
  maxDrafts: number;
  maxTextLength: number;
  saveOnServer: boolean;
};

export function normalizeDraftsConfig(config: Record<string, any> = {}): DraftsConfig {
  return {
    autoSave: toBoolean(config.autoSave, true),
    autoSaveDelayMs: toInt(config.autoSaveDelayMs, 500, 0, 10000),
    persist: toBoolean(config.persist, true),
    storageKey: typeof config.storageKey === 'string' && config.storageKey ? config.storageKey : DRAFTS_STORAGE_KEY,
    maxDrafts: toInt(config.maxDrafts, 100, 1, 1000),
    maxTextLength: toInt(config.maxTextLength, 4096, 1, 100000),
    saveOnServer: toBoolean(config.saveOnServer, false)
  };
}

type DraftEntry = {
  peerId: any;
  threadId: number;
  draft: any;
  updatedAt: number;
  dirty: boolean;
};

function draftKey(peerId: any, threadId?: number): string {
  return `${String(peerId)}:${threadId || 0}`;
}

function isEmptyDraft(draft: any): boolean {
  if(!draft) return true;
  if(draft._ === 'draftMessageEmpty') return true;
  if(draft._ === 'draftMessage') return !draft.message;
  return !draft.message;
}

function normalizeDraft(input: any, peerId: any, threadId: number, maxTextLength: number, now: number): any {
  if(input === undefined || input === null) return {_: 'draftMessageEmpty'};
  if(typeof input === 'string') {
    if(!input) return {_: 'draftMessageEmpty'};
    return {
      _: 'draftMessage',
      message: input.length > maxTextLength ? input.slice(0, maxTextLength) : input,
      entities: [],
      pFlags: {},
      date: Math.floor(now / 1000)
    };
  }
  if(typeof input !== 'object') return {_: 'draftMessageEmpty'};
  if(input._ === 'draftMessageEmpty') return {_: 'draftMessageEmpty'};
  let message = input.message ?? '';
  if(typeof message !== 'string') message = String(message ?? '');
  if(message.length > maxTextLength) message = message.slice(0, maxTextLength);
  if(!message) return {_: 'draftMessageEmpty'};
  const draft: any = {
    ...input,
    _: 'draftMessage',
    message,
    pFlags: input.pFlags ?? {},
    date: typeof input.date === 'number' ? input.date : Math.floor(now / 1000)
  };
  if(!Array.isArray(draft.entities)) draft.entities = input.entities ?? [];
  return draft;
}

export function createDraftsDomain(deps: DomainDeps): DraftsService & {dispose(): void} {
  const config = normalizeDraftsConfig(deps.config);
  const now = deps.now ?? Date.now;
  const storageApi = getLocalStorageApi(deps.storage);
  const entries = new Map<string, DraftEntry>();
  const timers = new Map<string, any>();
  let loaded = false;
  let errors = 0;
  let lastError: string | undefined;
  let saves = 0;
  let flushes = 0;

  const getDraftsManager = () => getManager(deps.getRootScope, 'appDraftsManager');

  const persist = () => {
    if(!config.persist) return;
    const list = [...entries.values()]
    .filter((entry) => !isEmptyDraft(entry.draft))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, config.maxDrafts)
    .map((entry) => ({
      peerId: entry.peerId,
      threadId: entry.threadId,
      draft: entry.draft,
      updatedAt: entry.updatedAt
    }));
    storageApi.setJSON(config.storageKey, list);
  };

  const loadPersisted = () => {
    if(loaded) return entries.size;
    loaded = true;
    if(!config.persist) return 0;
    const raw = storageApi.getJSON(config.storageKey, []);
    if(!Array.isArray(raw)) return 0;
    let count = 0;
    for(const item of raw.slice(0, config.maxDrafts)) {
      if(!item || typeof item !== 'object' || item.peerId === undefined) continue;
      const threadId = typeof item.threadId === 'number' ? item.threadId : 0;
      const draft = normalizeDraft(item.draft, item.peerId, threadId, config.maxTextLength, now());
      if(isEmptyDraft(draft)) continue;
      entries.set(draftKey(item.peerId, threadId), {
        peerId: item.peerId,
        threadId,
        draft,
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : now(),
        dirty: true
      });
      count++;
    }
    return count;
  };

  const clearTimer = (key: string) => {
    const timer = timers.get(key);
    if(timer !== undefined) {
      try {
        clearTimeout(timer);
      } catch {}
      timers.delete(key);
    }
  };

  const evictIfNeeded = () => {
    if(entries.size <= config.maxDrafts) return;
    const sorted = [...entries.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    while(entries.size > config.maxDrafts && sorted.length) {
      const [key] = sorted.shift()!;
      clearTimer(key);
      entries.delete(key);
    }
  };

  const getDraft = (peerId: any, threadId?: number) => {
    loadPersisted();
    const key = draftKey(peerId, threadId);
    const entry = entries.get(key);
    if(entry) return isEmptyDraft(entry.draft) ? undefined : entry.draft;
    if(peerId === undefined) return undefined;
    const manager = getDraftsManager();
    if(manager && typeof manager.getDraft === 'function') {
      try {
        const result = safeCall(manager, 'getDraft', [peerId, threadId]);
        if(result && typeof result.then === 'function') {
          result.then((draft: any) => {
            if(!draft || entries.has(key)) return;
            const normalized = normalizeDraft(draft, peerId, threadId || 0, config.maxTextLength, now());
            if(!isEmptyDraft(normalized)) {
              entries.set(key, {peerId, threadId: threadId || 0, draft: normalized, updatedAt: now(), dirty: false});
            }
          }).catch(() => {});
          return undefined;
        }
        const normalized = normalizeDraft(result, peerId, threadId || 0, config.maxTextLength, now());
        if(isEmptyDraft(normalized)) return undefined;
        entries.set(key, {peerId, threadId: threadId || 0, draft: normalized, updatedAt: now(), dirty: false});
        return normalized;
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
    return undefined;
  };

  const flush = async (peerId: any, threadId?: number) => {
    loadPersisted();
    const key = draftKey(peerId, threadId);
    clearTimer(key);
    const entry = entries.get(key);
    if(!entry) return {ok: true, flushed: false, reason: 'no-draft'};
    flushes++;
    const draft = entry.draft;
    const empty = isEmptyDraft(draft);
    const manager = getDraftsManager();
    if(!manager) {
      entry.dirty = false;
      if(empty) entries.delete(key);
      persist();
      return {ok: true, flushed: false, reason: 'manager-unavailable', local: true};
    }
    try {
      let result: any;
      if(typeof manager.syncDraft === 'function') {
        result = await safeCall(manager, 'syncDraft', [{
          peerId: entry.peerId,
          threadId: entry.threadId || undefined,
          localDraft: draft,
          saveOnServer: config.saveOnServer,
          force: true
        }]);
      } else if(empty && typeof manager.clearDraft === 'function') {
        result = await safeCall(manager, 'clearDraft', [{peerId: entry.peerId, threadId: entry.threadId || undefined}]);
      } else if(typeof manager.setDraft === 'function') {
        result = await safeCall(manager, 'setDraft', [entry.peerId, entry.threadId, draft.message ?? '', draft.entities]);
      }
      if(result === false) {
        return {ok: false, flushed: false, reason: 'rejected'};
      }
      entry.dirty = false;
      saves++;
      if(empty) entries.delete(key);
      persist();
      safeEmit(deps.emit, 'session/draft-saved', {
        peerId: entry.peerId,
        threadId: entry.threadId,
        empty,
        localOnly: false
      });
      return {ok: true, flushed: true, result};
    } catch(error) {
      errors++;
      lastError = error instanceof Error ? error.message : String(error);
      entry.dirty = true;
      persist();
      return {ok: false, flushed: false, error: lastError};
    }
  };

  const scheduleFlush = (key: string, peerId: any, threadId: number) => {
    if(!config.autoSave) return false;
    clearTimer(key);
    const delay = config.autoSaveDelayMs;
    if(delay <= 0) {
      void flush(peerId, threadId);
      return true;
    }
    try {
      const timer = setTimeout(() => {
        timers.delete(key);
        void flush(peerId, threadId);
      }, delay);
      timers.set(key, timer);
      return true;
    } catch {
      return false;
    }
  };

  const setDraft = (peerId: any, threadId: number, input: any) => {
    if(peerId === undefined || peerId === null) {
      return {ok: false, changed: false, reason: 'invalid-peer'};
    }
    loadPersisted();
    const resolvedThreadId = typeof threadId === 'number' && Number.isFinite(threadId) ? threadId : 0;
    const key = draftKey(peerId, resolvedThreadId);
    const previous = entries.get(key);
    const draft = normalizeDraft(input, peerId, resolvedThreadId, config.maxTextLength, now());
    let equal = false;
    if(previous) {
      try {
        equal = draftsAreEqual(previous.draft, draft);
      } catch {
        equal = false;
      }
    }
    if(previous && equal) {
      return {ok: true, changed: false, cached: true, scheduled: false, draft};
    }
    const entry: DraftEntry = {
      peerId,
      threadId: resolvedThreadId,
      draft,
      updatedAt: now(),
      dirty: true
    };
    entries.set(key, entry);
    evictIfNeeded();
    persist();
    const scheduled = scheduleFlush(key, peerId, resolvedThreadId);
    safeEmit(deps.emit, 'session/draft-changed', {
      peerId,
      threadId: resolvedThreadId,
      empty: isEmptyDraft(draft),
      length: draft.message?.length ?? 0
    });
    return {ok: true, changed: true, cached: true, scheduled, draft};
  };

  const clearDraft = (peerId: any, threadId?: number) => {
    return setDraft(peerId, threadId || 0, {_: 'draftMessageEmpty'});
  };

  const flushAll = async () => {
    loadPersisted();
    const keys = [...new Set([...entries.keys(), ...timers.keys()])];
    const results: any[] = [];
    for(const key of keys) {
      const entry = entries.get(key);
      if(entry) {
        results.push(await flush(entry.peerId, entry.threadId));
      } else {
        clearTimer(key);
      }
    }
    return {results, flushed: results.filter((item) => item.flushed).length};
  };

  const service: DraftsService & {dispose(): void} = {
    getDraft,
    setDraft,
    clearDraft,
    listDrafts() {
      loadPersisted();
      return [...entries.values()]
      .filter((entry) => !isEmptyDraft(entry.draft))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((entry) => ({
        peerId: entry.peerId,
        threadId: entry.threadId,
        draft: entry.draft,
        updatedAt: entry.updatedAt,
        dirty: entry.dirty
      }));
    },
    flush,
    flushAll,
    loadPersisted() {
      loaded = false;
      return loadPersisted();
    },
    getStats() {
      loadPersisted();
      let dirty = 0;
      for(const entry of entries.values()) if(entry.dirty) dirty++;
      return {
        cachedCount: entries.size,
        dirtyCount: dirty,
        timerCount: timers.size,
        saves,
        flushes,
        errors,
        lastError,
        autoSave: config.autoSave,
        autoSaveDelayMs: config.autoSaveDelayMs,
        maxDrafts: config.maxDrafts,
        maxTextLength: config.maxTextLength,
        persist: config.persist,
        available: !!getDraftsManager()
      };
    },
    async clearAll() {
      for(const key of [...timers.keys()]) clearTimer(key);
      entries.clear();
      if(config.persist) storageApi.remove(config.storageKey);
      const manager = getDraftsManager();
      if(manager && typeof manager.clearAllDrafts === 'function') {
        try {
          return await safeCall(manager, 'clearAllDrafts', []);
        } catch(error) {
          errors++;
          lastError = error instanceof Error ? error.message : String(error);
        }
      }
      return undefined;
    },
    getManager() {
      return getDraftsManager();
    },
    isAvailable() {
      return !!getDraftsManager();
    },
    dispose() {
      for(const key of [...timers.keys()]) clearTimer(key);
      persist();
    }
  };

  return service;
}

/*
 * P3a domain service: stickers / emoji (`sticker.sets`, plugin `svc.stickers`).
 *
 * Bridges `appStickersManager` / `appEmojiManager` / `appGifsManager` and
 * reuses tweb's pure sticker helpers (set type, added check, input builders,
 * stickered-media resolution). Adds a TTL cache for sticker-set lookups,
 * persisted recent/favourite sticker lists and an emoji search fallback.
 */

import getStickerSetType, {type StickerSetType} from '@appManagers/utils/stickers/getStickerSetType';
import isStickerSetAdded from '@appManagers/utils/stickers/isStickerSetAdded';
import {
  getStickerSetInputByLocalId,
  getStickerSetInputById,
  getStickerSetInputByShortName,
  getStickerSetInputByStickerSet
} from '@appManagers/utils/stickers/getStickerSetInput';
import getStickeredMedia from '@appManagers/utils/stickers/getStickeredMedia';
import {STICKERS_LOCAL_IDS} from '@appManagers/utils/stickers/constants';
import type {StickerSetsService} from '../services/defs/stickers';
import {
  createInFlightMap,
  getLocalStorageApi,
  getManager,
  LruTtlCache,
  safeEmit,
  safeCall,
  toBoolean,
  toInt,
  type DomainDeps
} from './shared';

export const STICKERS_STATE_STORAGE_KEY = 'tweb.domain.stickers.state';

export type StickersConfig = {
  maxRecent: number;
  maxFavorites: number;
  cacheTtlMs: number;
  enableEmojiSearch: boolean;
  enableGifs: boolean;
  stateKey: string;
};

export function normalizeStickersConfig(config: Record<string, any> = {}): StickersConfig {
  return {
    maxRecent: toInt(config.maxRecent, 24, 0, 200),
    maxFavorites: toInt(config.maxFavorites, 32, 0, 500),
    cacheTtlMs: toInt(config.cacheTtlMs, 2 * 60 * 1000, 0, 60 * 60 * 1000),
    enableEmojiSearch: toBoolean(config.enableEmojiSearch, true),
    enableGifs: toBoolean(config.enableGifs, true),
    stateKey: typeof config.stateKey === 'string' && config.stateKey ? config.stateKey : STICKERS_STATE_STORAGE_KEY
  };
}

const EMOJI_FALLBACK: Record<string, string[]> = {
  smile: ['😊', '😄', '🙂'],
  happy: ['😄', '😊', '😁'],
  laugh: ['😂', '🤣', '😆'],
  love: ['❤️', '😍', '🥰'],
  heart: ['❤️', '💚', '💙', '💜'],
  sad: ['😢', '😞', '😔'],
  cry: ['😭', '😢'],
  angry: ['😡', '😠'],
  ok: ['👌', '👍'],
  yes: ['👍', '✅'],
  no: ['👎', '❌'],
  fire: ['🔥'],
  star: ['⭐', '🌟'],
  party: ['🎉', '🥳'],
  think: ['🤔'],
  wave: ['👋'],
  wink: ['😉'],
  cool: ['😎'],
  laughcry: ['😂'],
  kiss: ['😘', '💋'],
  thumbsup: ['👍'],
  thumbsdown: ['👎'],
  check: ['✅'],
  cross: ['❌'],
  question: ['❓'],
  exclamation: ['❗']
};

function normalizeDocId(docOrId: any): any {
  if(docOrId === undefined || docOrId === null) return undefined;
  if(typeof docOrId === 'object') {
    if(docOrId.id !== undefined) return normalizeDocId(docOrId.id);
    if(docOrId.document_id !== undefined) return normalizeDocId(docOrId.document_id);
    try {
      return String(docOrId);
    } catch {
      return undefined;
    }
  }
  if(typeof docOrId === 'bigint') return String(docOrId);
  return docOrId;
}

function docIdKey(docOrId: any): string | undefined {
  const id = normalizeDocId(docOrId);
  return id === undefined ? undefined : String(id);
}

export function createStickersDomain(deps: DomainDeps): StickerSetsService & {dispose(): void} {
  const config = normalizeStickersConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(64, config.cacheTtlMs, now);
  const inFlight = createInFlightMap<any>();
  const storageApi = getLocalStorageApi(deps.storage);
  let recent: Array<{id: any; at: number}> = [];
  let favorites: Array<{id: any; at: number}> = [];
  let stateLoaded = false;
  let errors = 0;
  let searches = 0;
  let lastError: string | undefined;

  const getStickersManager = () => getManager(deps.getRootScope, 'appStickersManager');
  const getEmojiManager = () => getManager(deps.getRootScope, 'appEmojiManager');
  const getDocsManager = () => getManager(deps.getRootScope, 'appDocsManager');

  const loadState = () => {
    if(stateLoaded) return;
    stateLoaded = true;
    const raw = storageApi.getJSON(config.stateKey, {});
    if(raw && typeof raw === 'object') {
      if(Array.isArray(raw.recent)) {
        recent = raw.recent
        .filter((entry: any) => entry && entry.id !== undefined)
        .slice(0, config.maxRecent)
        .map((entry: any) => ({id: entry.id, at: typeof entry.at === 'number' ? entry.at : 0}));
      }
      if(Array.isArray(raw.favorites)) {
        favorites = raw.favorites
        .filter((entry: any) => entry && entry.id !== undefined)
        .slice(0, config.maxFavorites)
        .map((entry: any) => ({id: entry.id, at: typeof entry.at === 'number' ? entry.at : 0}));
      }
    }
  };

  const saveState = () => {
    storageApi.setJSON(config.stateKey, {recent, favorites});
  };

  const decorateDoc = (id: any) => {
    const docs = getDocsManager();
    const doc = docs ? safeCall(docs, 'getDoc', [id]) : undefined;
    return doc ?? undefined;
  };

  const getSetType = (set: any): StickerSetType => {
    try {
      return getStickerSetType(set ?? {});
    } catch {
      return 'stickers';
    }
  };

  const isSetAdded = (set: any): boolean => {
    try {
      return !!isStickerSetAdded(set);
    } catch {
      return false;
    }
  };

  const getSetInput = (target: any): any => {
    if(target === undefined || target === null) return undefined;
    if(typeof target === 'string') {
      const trimmed = target.trim();
      if(!trimmed) return undefined;
      const local = (STICKERS_LOCAL_IDS as Record<string, string>)[trimmed.toUpperCase()] ?? trimmed;
      if((STICKERS_LOCAL_IDS as any)[trimmed.toUpperCase()]) {
        return getStickerSetInputByLocalId(local as any);
      }
      return getStickerSetInputByShortName(trimmed.replace(/^@/, ''));
    }
    if(typeof target === 'object') {
      if(typeof target._ === 'string' && target._.startsWith('inputStickerSet')) return target;
      if(target.set && typeof target.set === 'object' && target.set.id !== undefined) {
        return getStickerSetInputByStickerSet(target.set);
      }
      if(target.id !== undefined && target.access_hash !== undefined) {
        return getStickerSetInputByStickerSet(target);
      }
      if(typeof target.short_name === 'string') {
        return getStickerSetInputByShortName(target.short_name);
      }
      if(typeof target.id === 'string' && (STICKERS_LOCAL_IDS as any)[target.id]) {
        return getStickerSetInputByLocalId((STICKERS_LOCAL_IDS as any)[target.id]);
      }
      if(target.id !== undefined) {
        return getStickerSetInputById({id: target.id, access_hash: target.access_hash});
      }
    }
    return undefined;
  };

  const setCacheKey = (input: any): string => {
    if(!input) return 'invalid';
    if(input._ === 'inputStickerSetID') return `id:${input.id}`;
    if(input._ === 'inputStickerSetShortName') return `short:${input.short_name}`;
    if(input._ === 'inputStickerSetDice') return `dice:${input.emoticon}`;
    return `${input._}:${input.id ?? input.short_name ?? input.emoticon ?? ''}`;
  };

  const getSet = async (target: any, options: Record<string, any> = {}) => {
    const input = getSetInput(target);
    if(!input) return undefined;
    const key = setCacheKey(input);
    if(options.useCache !== false) {
      const cached = cache.get(key);
      if(cached !== undefined) return cached;
    }
    if(inFlight.has(key)) return inFlight.get(key);
    const manager = getStickersManager();
    if(!manager || typeof manager.getStickerSet !== 'function') return undefined;
    const promise = (async () => {
      try {
        const result = await safeCall(manager, 'getStickerSet', [input, options]);
        if(result !== undefined) cache.set(key, result);
        return result;
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
        return undefined;
      } finally {
        inFlight.delete(key);
      }
    })();
    inFlight.set(key, promise);
    return promise;
  };

  const toggleSet = async (set: any) => {
    const manager = getStickersManager();
    if(!manager || typeof manager.toggleStickerSet !== 'function') return undefined;
    try {
      const result = await safeCall(manager, 'toggleStickerSet', [set]);
      const input = getSetInput(set);
      if(input) cache.delete(setCacheKey(input));
      if(set && set.id !== undefined) {
        cache.delete(setCacheKey(getStickerSetInputById({id: set.id, access_hash: set.access_hash})));
        // the same set may also be cached by short name / local id key
        for(const key of cache.keys()) {
          const cached = cache.peek(key);
          if(cached?.set?.id !== undefined && String(cached.set.id) === String(set.id)) cache.delete(key);
        }
      }
      safeEmit(deps.emit, 'session/sticker-set-toggled', {id: set?.id, added: !isSetAdded(set)});
      return result;
    } catch(error) {
      errors++;
      lastError = error instanceof Error ? error.message : String(error);
      return undefined;
    }
  };

  const decorateSet = (raw: any) => {
    const set = raw?.set ?? raw;
    return {
      raw,
      set,
      id: set?.id,
      title: set?.title,
      type: getSetType(set),
      added: isSetAdded(set)
    };
  };

  const searchSets = async (query: string, options: Record<string, any> = {}) => {
    searches++;
    const q = String(query ?? '').trim().toLowerCase();
    const limit = toInt(options.limit, 20, 1, 100);
    const manager = getStickersManager();
    if(manager && typeof manager.searchStickerSets === 'function' && !options.localOnly) {
      try {
        const result = await safeCall(manager, 'searchStickerSets', [q, options.excludeFeatured !== false]);
        if(Array.isArray(result)) {
          return result.slice(0, limit).map(decorateSet);
        }
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
    // fallback: filter cached sets by title
    const matched: any[] = [];
    for(const key of cache.keys()) {
      const value = cache.peek(key);
      const set = value?.set ?? value;
      if(!set) continue;
      if(!q || String(set.title ?? '').toLowerCase().includes(q)) matched.push(decorateSet(value));
      if(matched.length >= limit) break;
    }
    return matched;
  };

  const searchStickers = async (query: string) => {
    const q = String(query ?? '').trim();
    if(!q) return [];
    const manager = getStickersManager();
    if(!manager || typeof manager.searchStickers !== 'function') return [];
    try {
      const result = await safeCall(manager, 'searchStickers', [q]);
      return Array.isArray(result) ? result : [];
    } catch(error) {
      errors++;
      lastError = error instanceof Error ? error.message : String(error);
      return [];
    }
  };

  const fallbackEmojiSearch = (q: string, limit: number) => {
    const query = q.toLowerCase();
    const out: Array<{emoji: string; source: string}> = [];
    const seen = new Set<string>();
    const push = (emoji: string) => {
      if(seen.has(emoji) || out.length >= limit) return;
      seen.add(emoji);
      out.push({emoji, source: 'local'});
    };
    for(const [keyword, emojis] of Object.entries(EMOJI_FALLBACK)) {
      if(keyword === query || keyword.startsWith(query) || (query.length >= 2 && keyword.includes(query))) {
        for(const emoji of emojis) push(emoji);
      }
    }
    for(const char of Array.from(q)) {
      if(char.length > 0 && /[^\x00-\x7F]/.test(char)) push(char);
    }
    return out;
  };

  const searchEmojis = async (query: string, options: Record<string, any> = {}) => {
    const q = String(query ?? '').trim();
    const limit = toInt(options.limit, 40, 1, 200);
    if(!q) return [];
    if(!config.enableEmojiSearch && !options.force) return [];
    const emojiManager = getEmojiManager();
    if(emojiManager && typeof emojiManager.prepareAndSearchEmojis === 'function') {
      try {
        const result = await safeCall(emojiManager, 'prepareAndSearchEmojis', [{
          q,
          limit,
          minChars: toInt(options.minChars, 1, 1, 4),
          addCustom: options.addCustom !== false
        }]);
        if(Array.isArray(result) && result.length) {
          return result.slice(0, limit).map((entry: any) => ({
            ...entry,
            emoji: typeof entry === 'string' ? entry : entry?.emoji,
            source: 'manager'
          }));
        }
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
    return fallbackEmojiSearch(q, limit);
  };

  const recordRecent = (docOrId: any) => {
    const key = docIdKey(docOrId);
    if(key === undefined || config.maxRecent <= 0) return false;
    loadState();
    recent = [{id: normalizeDocId(docOrId), at: now()}, ...recent.filter((entry) => String(entry.id) !== key)]
    .slice(0, config.maxRecent);
    saveState();
    return true;
  };

  const getRecent = (limit?: number) => {
    loadState();
    const max = typeof limit === 'number' ? Math.max(0, Math.floor(limit)) : recent.length;
    return recent.slice(0, max).map((entry) => ({...entry, doc: decorateDoc(entry.id)}));
  };

  const clearRecent = async () => {
    recent = [];
    saveState();
    const manager = getStickersManager();
    if(manager && typeof manager.clearRecentStickers === 'function') {
      try {
        return await safeCall(manager, 'clearRecentStickers', []);
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
    return undefined;
  };

  const isFavorite = (docId: any) => {
    const key = docIdKey(docId);
    if(key === undefined) return false;
    loadState();
    return favorites.some((entry) => String(entry.id) === key);
  };

  const getFavorites = (limit?: number) => {
    loadState();
    const max = typeof limit === 'number' ? Math.max(0, Math.floor(limit)) : favorites.length;
    return favorites.slice(0, max).map((entry) => ({...entry, doc: decorateDoc(entry.id)}));
  };

  const toggleFavorite = async (docId: any) => {
    const key = docIdKey(docId);
    if(key === undefined || config.maxFavorites <= 0) return false;
    loadState();
    const currentlyFavorite = isFavorite(docId);
    const manager = getStickersManager();
    if(manager && typeof manager.faveSticker === 'function') {
      try {
        await safeCall(manager, 'faveSticker', [docId, currentlyFavorite]);
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
    if(currentlyFavorite) {
      favorites = favorites.filter((entry) => String(entry.id) !== key);
      saveState();
      return false;
    }
    favorites = [{id: normalizeDocId(docId), at: now()}, ...favorites].slice(0, config.maxFavorites);
    saveState();
    return true;
  };

  const extractCustomEmojiIds = (message: any) => {
    const ids: any[] = [];
    const seen = new Set<string>();
    const addId = (id: any) => {
      const key = docIdKey(id);
      if(key === undefined || seen.has(key)) return;
      seen.add(key);
      ids.push(id);
    };
    const visitEntities = (entities: any) => {
      if(!Array.isArray(entities)) return;
      for(const entity of entities) {
        if(entity && entity._ === 'messageEntityCustomEmoji' && entity.document_id !== undefined) {
          addId(entity.document_id);
        }
      }
    };
    if(!message || typeof message !== 'object') return ids;
    visitEntities(message.entities);
    const richMessage = message.rich_message;
    if(richMessage && Array.isArray(richMessage.blocks)) {
      for(const block of richMessage.blocks) {
        if(block && block.text) visitEntities(block.text.entities);
      }
    }
    const reactions = message.reactions;
    if(reactions && Array.isArray(reactions.results)) {
      for(const result of reactions.results) {
        if(result?.reaction?._ === 'reactionCustomEmoji') addId(result.reaction.document_id);
      }
    }
    const poll = message.media?.poll;
    if(poll) {
      visitEntities(poll.question?.entities);
      for(const answer of poll.answers || []) visitEntities(answer?.text?.entities);
    }
    const todo = message.media?.todo;
    if(todo) {
      visitEntities(todo.title?.entities);
      for(const item of todo.list || []) visitEntities(item?.title?.entities);
    }
    return ids;
  };

  const service: StickerSetsService & {dispose(): void} = {
    getSetType,
    isSetAdded,
    getSetInput,
    getSet,
    toggleSet,
    searchSets,
    searchStickers,
    searchEmojis,
    recordRecent,
    getRecent,
    clearRecent,
    toggleFavorite,
    isFavorite,
    getFavorites,
    getStickeredMedia(media: any) {
      try {
        return getStickeredMedia(media);
      } catch {
        return undefined;
      }
    },
    extractCustomEmojiIds,
    getStats() {
      loadState();
      return {
        ...cache.stats(),
        recentCount: recent.length,
        favoritesCount: favorites.length,
        searches,
        errors,
        lastError,
        enableEmojiSearch: config.enableEmojiSearch,
        enableGifs: config.enableGifs,
        inFlight: inFlight.size
      };
    },
    getManager() {
      return getStickersManager();
    },
    isAvailable() {
      return !!getStickersManager();
    },
    dispose() {
      cache.clear();
      inFlight.clear();
      saveState();
    }
  };

  return service;
}

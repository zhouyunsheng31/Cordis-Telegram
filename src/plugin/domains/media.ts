/*
 * P3a domain service: media download/cache (`media.cache`, plugin `svc.media`).
 *
 * Wraps `app.files` (apiFileManager / appDocsManager) with:
 *  - media key extraction + download-option planning through tweb's existing
 *    getDocumentDownloadOptions / getPhotoDownloadOptions helpers;
 *  - LRU + TTL cache of completed download results with hit/miss stats;
 *  - in-flight deduplication and a configurable concurrency limiter;
 *  - a persisted recent-download list (app.storage) and session events.
 *
 * Every manager/storage touch is guarded: a missing manager or a throwing
 * helper degrades to `undefined` / an error result instead of crashing.
 */

import getDocumentDownloadOptions from '@appManagers/utils/docs/getDocumentDownloadOptions';
import getPhotoDownloadOptions from '@appManagers/utils/photos/getPhotoDownloadOptions';
import type {MediaCacheService} from '../services/defs/media';
import {
  createConcurrencyLimiter,
  createInFlightMap,
  getLocalStorageApi,
  getManager,
  LruTtlCache,
  readPersistedList,
  safeEmit,
  toBoolean,
  toInt,
  writePersistedList,
  type DomainDeps
} from './shared';

export const MEDIA_RECENT_STORAGE_KEY = 'tweb.domain.media.recent';

export type MediaConfig = {
  maxCacheEntries: number;
  cacheTtlMs: number;
  maxConcurrentDownloads: number;
  recentLimit: number;
  cacheEnabled: boolean;
  persistRecent: boolean;
  maxFileSizeBytes: number;
};

export function normalizeMediaConfig(config: Record<string, any> = {}): MediaConfig {
  return {
    maxCacheEntries: toInt(config.maxCacheEntries, 64, 0, 2048),
    cacheTtlMs: toInt(config.cacheTtlMs, 5 * 60 * 1000, 0, 24 * 60 * 60 * 1000),
    maxConcurrentDownloads: toInt(config.maxConcurrentDownloads, 2, 1, 16),
    recentLimit: toInt(config.recentLimit, 12, 0, 100),
    cacheEnabled: toBoolean(config.cacheEnabled, true),
    persistRecent: toBoolean(config.persistRecent, true),
    maxFileSizeBytes: toInt(config.maxFileSizeBytes, 0, 0, Number.MAX_SAFE_INTEGER)
  };
}

export type MediaDeps = DomainDeps & {
  files?: any;
};

type MediaRef = {
  key: string;
  kind: 'document' | 'photo' | 'url' | 'options';
  doc?: any;
  photo?: any;
  url?: string;
  media?: any;
};

function pickPhotoSize(photo: any, sizeType?: string) {
  const sizes: any[] = Array.isArray(photo?.sizes) ? photo.sizes : Array.isArray(photo?.thumbs) ? photo.thumbs : [];
  if(!sizes.length) return undefined;
  if(sizeType) {
    const matched = sizes.find((size) => size?.type === sizeType);
    if(matched) return matched;
  }
  let best: any;
  let bestScore = -1;
  for(const size of sizes) {
    if(!size || size._ === 'photoSizeEmpty' || size._ === 'photoStrippedSize') continue;
    const score = typeof size.size === 'number' ? size.size : (size.w || 0) * (size.h || 0);
    if(score >= bestScore) {
      best = size;
      bestScore = score;
    }
  }
  return best ?? sizes[sizes.length - 1];
}

export function extractMediaRef(media: any, options: Record<string, any> = {}): MediaRef | undefined {
  if(media === undefined || media === null) return undefined;
  if(typeof media === 'string') {
    return {key: `url:${media}`, kind: 'url', url: media, media};
  }
  if(typeof media !== 'object') return undefined;

  let doc: any;
  let photo: any;
  let kind: MediaRef['kind'] | undefined;

  if(media._ === 'messageMediaDocument' && media.document) {
    doc = media.document;
    kind = 'document';
  } else if(media._ === 'messageMediaPhoto' && media.photo) {
    photo = media.photo;
    kind = 'photo';
  } else if(media._ === 'document' || (media.id !== undefined && media.access_hash !== undefined && media.mime_type)) {
    doc = media;
    kind = 'document';
  } else if(media._ === 'photo' || Array.isArray(media.sizes)) {
    photo = media;
    kind = 'photo';
  } else if(media.location && media.dcId !== undefined) {
    return {key: `options:${media.location._ || 'loc'}:${media.location.id ?? media.location.photo_id ?? media.location.local_id ?? ''}`, kind: 'options', media};
  } else if(media.url) {
    return {key: `url:${media.url}`, kind: 'url', url: media.url, media};
  } else if(media.id !== undefined) {
    return {key: `media:${media._ || 'obj'}:${media.id}`, kind: 'options', media};
  }

  if(doc) {
    const thumbSuffix = options.thumb?.type ? `:${options.thumb.type}` : '';
    return {key: `doc:${doc.id}${thumbSuffix}`, kind: 'document', doc, media};
  }
  if(photo) {
    const sizeType = options.thumb?.type || options.sizeType;
    const suffix = sizeType ? `:${sizeType}` : '';
    return {key: `photo:${photo.id}${suffix}`, kind: 'photo', photo, media};
  }
  return undefined;
}

export function createMediaDomain(deps: MediaDeps): MediaCacheService & {dispose(): void} {
  const config = normalizeMediaConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.maxCacheEntries, config.cacheTtlMs, now);
  const inFlight = createInFlightMap<any>();
  const limiter = createConcurrencyLimiter(config.maxConcurrentDownloads);
  const storageApi = getLocalStorageApi(deps.storage);
  let recent: any[] = [];
  let recentLoaded = false;
  let downloads = 0;
  let errors = 0;
  let lastError: string | undefined;

  const loadRecent = () => {
    if(recentLoaded) return;
    recentLoaded = true;
    if(!config.persistRecent || config.recentLimit <= 0) return;
    recent = readPersistedList<any>(storageApi, MEDIA_RECENT_STORAGE_KEY, config.recentLimit)
    .filter((entry) => entry && typeof entry === 'object' && typeof entry.key === 'string');
  };

  const saveRecent = () => {
    if(!config.persistRecent) return;
    writePersistedList(storageApi, MEDIA_RECENT_STORAGE_KEY, recent, config.recentLimit);
  };

  const resolveKey = (keyOrMedia: any): string | undefined => {
    if(typeof keyOrMedia === 'string') return keyOrMedia;
    return extractMediaRef(keyOrMedia)?.key;
  };

  const resolveFiles = () => {
    if(deps.files && (typeof deps.files.downloadMedia === 'function' || typeof deps.files.download === 'function')) {
      let available = true;
      try {
        if(typeof deps.files.isAvailable === 'function') available = !!deps.files.isAvailable();
      } catch {
        available = false;
      }
      if(available) return deps.files;
    }
    const manager = getManager(deps.getRootScope, 'apiFileManager');
    if(manager) return manager;
    if(deps.files && typeof deps.files.downloadMedia === 'function') {
      // only when rootScope is healthy (isAvailable() true) would the facade work
      try {
        if(typeof deps.files.isAvailable !== 'function' || deps.files.isAvailable()) return deps.files;
      } catch {}
    }
    return undefined;
  };

  const planDownload = (media: any, options: Record<string, any> = {}) => {
    const ref = extractMediaRef(media, options);
    if(!ref) return {ok: false, key: undefined, reason: 'unsupported-media'};
    if(config.maxFileSizeBytes > 0) {
      // size is checked after planning below
    }
    const queueId = options.queueId;
    const onlyCache = options.onlyCache;
    let planned: any;
    try {
      if(ref.kind === 'document' && ref.doc) {
        planned = getDocumentDownloadOptions(ref.doc, {thumb: options.thumb, queueId, onlyCache});
        if(options.fileName) planned.fileName = options.fileName;
      } else if(ref.kind === 'photo' && ref.photo) {
        const size = options.thumb || pickPhotoSize(ref.photo, options.sizeType);
        if(!size) return {ok: false, key: ref.key, reason: 'no-photo-size'};
        planned = getPhotoDownloadOptions(ref.photo, size, queueId, onlyCache);
      } else if(ref.kind === 'url') {
        planned = {url: ref.url ?? ref.media?.url, fileName: options.fileName, queueId, onlyCache};
      } else {
        planned = {...(ref.media || {})};
      }
    } catch(error) {
      errors++;
      lastError = error instanceof Error ? error.message : String(error);
      return {ok: false, key: ref.key, reason: 'plan-failed', error: lastError};
    }

    if(options.fileName && typeof planned === 'object') planned.fileName = options.fileName;
    if(!planned || typeof planned !== 'object') {
      return {ok: false, key: ref.key, reason: 'invalid-options'};
    }
    if(config.maxFileSizeBytes > 0 && typeof planned.size === 'number' && planned.size > config.maxFileSizeBytes) {
      return {ok: false, key: ref.key, kind: ref.kind, reason: 'too-large', size: planned.size, options: planned};
    }

    return {
      ok: true,
      key: ref.key,
      kind: ref.kind,
      options: planned,
      size: planned.size,
      mimeType: planned.mimeType,
      fileName: planned.fileName,
      cached: config.cacheEnabled && !!cache.peek(ref.key)
    };
  };

  const rememberRecent = (key: string, kind: string, planned: any, result: any) => {
    if(config.recentLimit <= 0) return;
    loadRecent();
    recent = [
      {
        key,
        kind,
        at: now(),
        fileName: planned.fileName || result?.fileName,
        size: planned.size ?? result?.size,
        mimeType: planned.mimeType || result?.mimeType
      },
      ...recent.filter((entry) => entry.key !== key)
    ].slice(0, config.recentLimit);
    saveRecent();
  };

  const invokeDownload = async (ref: MediaRef, planned: any, options: Record<string, any>) => {
    const files = resolveFiles();
    if(!files) return undefined;
    const payload = {
      ...options,
      ...planned,
      media: ref.kind === 'url' ? ref.url ?? options.media : options.media ?? ref.media
    };
    delete payload.useCache;
    delete payload.force;
    delete payload.noCache;
    try {
      if(ref.kind === 'url' && typeof files.downloadMediaURL === 'function') {
        return await files.downloadMediaURL(ref.url ?? payload.url, payload);
      }
      if(typeof files.downloadMedia === 'function') {
        return await files.downloadMedia(payload);
      }
      if(typeof files.download === 'function') {
        return await files.download(payload);
      }
      return undefined;
    } catch(error) {
      errors++;
      lastError = error instanceof Error ? error.message : String(error);
      return undefined;
    }
  };

  const download = async (media: any, options: Record<string, any> = {}) => {
    const plannedInfo = planDownload(media, options);
    if(!plannedInfo.ok) return undefined;
    const key: string = plannedInfo.key!;
    const useCache = config.cacheEnabled && options.useCache !== false && options.force !== true;
    if(useCache) {
      const cached = cache.get(key);
      if(cached !== undefined) {
        safeEmit(deps.emit, 'session/media-cached', {key, hit: true});
        return cached;
      }
    }
    if(!options.force && inFlight.has(key)) {
      return inFlight.get(key);
    }

    const ref = extractMediaRef(media, options)!;
    const promise = limiter.run(async () => {
      const result = await invokeDownload(ref, plannedInfo.options, options);
      if(result !== undefined && config.cacheEnabled && options.noCache !== true) {
        cache.set(key, result);
      }
      if(result !== undefined) {
        downloads++;
        rememberRecent(key, ref.kind, plannedInfo.options, result);
        safeEmit(deps.emit, 'session/media-downloaded', {
          key,
          kind: ref.kind,
          size: plannedInfo.size,
          mimeType: plannedInfo.mimeType
        });
      }
      return result;
    }).finally(() => {
      if(inFlight.get(key) === promise) inFlight.delete(key);
    });

    inFlight.set(key, promise);
    return promise;
  };

  const preload = async (medias: any[], options: Record<string, any> = {}): Promise<any[]> => {
    if(!Array.isArray(medias) || !medias.length) return [];
    const results = await Promise.all(medias.map(async (media): Promise<any> => {
      try {
        return await download(media, options);
      } catch {
        return undefined;
      }
    }));
    return results;
  };

  const service: MediaCacheService & {dispose(): void} = {
    planDownload,
    download,
    preload,
    getCached(key: any) {
      if(!config.cacheEnabled) return undefined;
      const resolved = resolveKey(key);
      if(!resolved) return undefined;
      const value = cache.get(resolved);
      if(value !== undefined) safeEmit(deps.emit, 'session/media-cached', {key: resolved, hit: true});
      return value;
    },
    putCached(key: any, value: any) {
      if(!config.cacheEnabled) return false;
      const resolved = resolveKey(key);
      if(!resolved) return false;
      return cache.set(resolved, value);
    },
    invalidate(key?: any) {
      if(key === undefined) {
        const had = cache.size > 0;
        cache.clear();
        return had;
      }
      const resolved = resolveKey(key);
      if(!resolved) return false;
      return cache.delete(resolved);
    },
    clearCache() {
      cache.clear();
    },
    getCacheStats() {
      loadRecent();
      const stats = cache.stats();
      return {
        ...stats,
        enabled: config.cacheEnabled,
        inFlight: inFlight.size,
        activeDownloads: limiter.active,
        queuedDownloads: limiter.queued,
        downloads,
        errors,
        lastError,
        recentCount: recent.length,
        maxConcurrentDownloads: config.maxConcurrentDownloads,
        maxFileSizeBytes: config.maxFileSizeBytes
      };
    },
    getRecent(limit?: number) {
      loadRecent();
      const max = typeof limit === 'number' ? Math.max(0, Math.floor(limit)) : recent.length;
      return recent.slice(0, max).map((entry) => ({...entry}));
    },
    getManager() {
      try {
        return deps.files?.getManager?.() ?? getManager(deps.getRootScope, 'apiFileManager');
      } catch {
        return getManager(deps.getRootScope, 'apiFileManager');
      }
    },
    isAvailable() {
      return !!resolveFiles() || !!getManager(deps.getRootScope, 'apiFileManager');
    },
    dispose() {
      cache.clear();
      inFlight.clear();
      if(config.persistRecent) saveRecent();
    }
  };

  return service;
}

/*
 * P5a fine domain services: files (docs / photos / web / downloads / uploads).
 *
 * Each service wraps existing tweb document/photo/web-file helpers and adds
 * a small, testable layer of its own: cached lookups, MIME/kind planning,
 * queueing/deduplication, persisted history and session events. All external
 * touches are guarded so a missing manager/storage degrades to a safe value.
 */

import getDocumentDownloadOptions from '@appManagers/utils/docs/getDocumentDownloadOptions';
import getDocumentInput from '@appManagers/utils/docs/getDocumentInput';
import getDocumentInputFileName from '@appManagers/utils/docs/getDocumentInputFileName';
import getDocumentNameToCopy from '@appManagers/utils/docs/getDocumentNameToCopy';
import getDocumentURL from '@appManagers/utils/docs/getDocumentURL';
import isPlayableDocument from '@appManagers/utils/docs/isPlayableDocument';
import canVideoBeAnimated from '@appManagers/utils/docs/canVideoBeAnimated';
import getAudioAttribute from '@appManagers/utils/docs/getAudioAttribute';
import getAudioTitles from '@appManagers/utils/docs/getAudioTitles';
import choosePhotoSize from '@appManagers/utils/photos/choosePhotoSize';
import chooseProfileVideoSize from '@appManagers/utils/photos/chooseProfileVideoSize';
import getPhotoDownloadOptions from '@appManagers/utils/photos/getPhotoDownloadOptions';
import getPhotoInput from '@appManagers/utils/photos/getPhotoInput';
import getPhotoMediaInput from '@appManagers/utils/photos/getPhotoMediaInput';
import generatePhotoForExtendedMediaPreview from '@appManagers/utils/photos/generatePhotoForExtendedMediaPreview';
import getWebFileDownloadOptions from '@appManagers/utils/webFiles/getWebFileDownloadOptions';
import isWebFileLocation from '@appManagers/utils/webFiles/isWebFileLocation';
import getWebDocumentDownloadOptions from '@appManagers/utils/webDocs/getWebDocumentDownloadOptions';
import isWebDocument from '@appManagers/utils/webDocs/isWebDocument';
import type {
  FileDocsService,
  FileDownloadsService,
  FilePhotosService,
  FileUploadsService,
  FileWebService
} from '../../services/defs/fine';
import {
  createConcurrencyLimiter,
  getLocalStorageApi,
  getManager,
  LruTtlCache,
  readPersistedList,
  safeCall,
  safeEmit,
  toBoolean,
  toInt,
  writePersistedList,
  type DomainDeps
} from '../shared';

export type FineFilesDeps = DomainDeps & {files?: any};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/* -------------------------------------------------------------------------- */
/* svc.docs — file.docs                                                        */
/* -------------------------------------------------------------------------- */

export type DocsConfig = {cacheTtlMs: number; maxCacheEntries: number; persistCache: boolean};

export function normalizeDocsConfig(config: Record<string, any> = {}): DocsConfig {
  return {
    cacheTtlMs: toInt(config.cacheTtlMs, 5 * 60 * 1000, 0, 24 * 60 * 60 * 1000),
    maxCacheEntries: toInt(config.maxCacheEntries, 64, 0, 1024),
    persistCache: toBoolean(config.persistCache, true)
  };
}

export function createDocsDomain(deps: FineFilesDeps): FileDocsService & {dispose(): void} {
  const config = normalizeDocsConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.maxCacheEntries, config.cacheTtlMs, now);
  const storageApi = getLocalStorageApi(deps.storage);
  let calls = 0;
  let errors = 0;
  let lastError: string | undefined;

  const track = <T>(fn: () => T, fallback: T): T => {
    calls++;
    try {
      return fn();
    } catch(error) {
      errors++;
      lastError = errorMessage(error);
      return fallback;
    }
  };

  const docKey = (doc: any, ...args: any[]) => {
    const id = doc?.id ?? doc?.document_id ?? 'unknown';
    return `${String(id)}|${args.map((arg) => typeof arg === 'object' ? JSON.stringify(arg) : String(arg)).join(',')}`;
  };

  return {
    getDocumentDownloadOptions(doc, options) {
      return track(() => getDocumentDownloadOptions(doc, options), undefined);
    },
    getDocumentInput(doc) {
      return track(() => getDocumentInput(doc), undefined);
    },
    getDocumentInputFileName(doc, thumbSize) {
      return track(() => getDocumentInputFileName(doc, thumbSize), undefined);
    },
    getDocumentNameToCopy(doc) {
      return track(() => getDocumentNameToCopy(doc), undefined);
    },
    getDocumentURL(doc, ...args) {
      const key = docKey(doc, ...args);
      const cached = cache.get(key);
      if(cached !== undefined) return cached;
      const value = track(() => (getDocumentURL as any)(doc, ...args), undefined);
      if(value !== undefined && config.cacheTtlMs > 0) cache.set(key, value);
      return value;
    },
    isPlayableDocument(doc) {
      return !!track(() => isPlayableDocument(doc), false);
    },
    canVideoBeAnimated(args) {
      return !!track(() => canVideoBeAnimated(args), false);
    },
    getAudioAttribute(doc) {
      return track(() => getAudioAttribute(doc), undefined);
    },
    getAudioTitles(doc) {
      return track(() => getAudioTitles(doc), undefined);
    },
    getCachedUrl(key) {
      return cache.get(String(key));
    },
    clearCache() {
      cache.clear();
      if(config.persistCache) storageApi.remove('tweb.domain.docs.cache');
    },
    getStats() {
      return {calls, errors, lastError, cache: cache.stats(), docsManager: !!getManager(deps.getRootScope, 'appDocsManager')};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      cache.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.photos — file.photos                                                    */
/* -------------------------------------------------------------------------- */

export type PhotosConfig = {maxCacheEntries: number; cacheTtlMs: number; dprAware: boolean};

export function normalizePhotosConfig(config: Record<string, any> = {}): PhotosConfig {
  return {
    maxCacheEntries: toInt(config.maxCacheEntries, 64, 0, 1024),
    cacheTtlMs: toInt(config.cacheTtlMs, 5 * 60 * 1000, 0, 24 * 60 * 60 * 1000),
    dprAware: toBoolean(config.dprAware, true)
  };
}

export function createPhotosDomain(deps: FineFilesDeps): FilePhotosService & {dispose(): void} {
  const config = normalizePhotosConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.maxCacheEntries, config.cacheTtlMs, now);
  let calls = 0;
  let errors = 0;
  let lastError: string | undefined;

  const track = <T>(fn: () => T, fallback: T): T => {
    calls++;
    try {
      return fn();
    } catch(error) {
      errors++;
      lastError = errorMessage(error);
      return fallback;
    }
  };

  const photoKey = (photo: any, ...args: any[]) => `${String(photo?.id ?? 'photo')}|${args.join(',')}`;

  return {
    choosePhotoSize(photo, boxWidth = 0, boxHeight = 0, useBytes = false, pushDocumentSize = false) {
      const key = photoKey(photo, boxWidth, boxHeight, useBytes, pushDocumentSize, config.dprAware ? (typeof window !== 'undefined' ? window.devicePixelRatio : 1) : 1);
      const cached = cache.get(key);
      if(cached !== undefined) return cached;
      const value = track(() => choosePhotoSize(photo, boxWidth, boxHeight, useBytes, pushDocumentSize), undefined);
      if(value !== undefined && config.cacheTtlMs > 0) cache.set(key, value);
      return value;
    },
    chooseProfileVideoSize(photo, ...args) {
      return track(() => (chooseProfileVideoSize as any)(photo, ...args), undefined);
    },
    getPhotoDownloadOptions(photo, photoSize, queueId, onlyCache) {
      return track(() => getPhotoDownloadOptions(photo, photoSize, queueId, onlyCache), undefined);
    },
    getPhotoInput(photo) {
      return track(() => getPhotoInput(photo), undefined);
    },
    getPhotoMediaInput(photo) {
      return track(() => getPhotoMediaInput(photo), undefined);
    },
    generatePhotoForExtendedMediaPreview(media) {
      return track(() => generatePhotoForExtendedMediaPreview(media), undefined);
    },
    getStats() {
      return {calls, errors, lastError, cache: cache.stats(), photosManager: !!getManager(deps.getRootScope, 'appPhotosManager')};
    },
    clearCache() {
      cache.clear();
    },
    isAvailable() {
      return true;
    },
    dispose() {
      cache.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.web-files — file.web                                                    */
/* -------------------------------------------------------------------------- */

export type WebFilesConfig = {maxCacheEntries: number; cacheTtlMs: number};

export function normalizeWebFilesConfig(config: Record<string, any> = {}): WebFilesConfig {
  return {
    maxCacheEntries: toInt(config.maxCacheEntries, 32, 0, 512),
    cacheTtlMs: toInt(config.cacheTtlMs, 5 * 60 * 1000, 0, 24 * 60 * 60 * 1000)
  };
}

export function createWebFilesDomain(deps: FineFilesDeps): FileWebService & {dispose(): void} {
  const config = normalizeWebFilesConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.maxCacheEntries, config.cacheTtlMs, now);
  let calls = 0;
  let errors = 0;
  let lastError: string | undefined;

  const track = <T>(fn: () => T, fallback: T): T => {
    calls++;
    try {
      return fn();
    } catch(error) {
      errors++;
      lastError = errorMessage(error);
      return fallback;
    }
  };

  const resolveDownloadOptions = (target: any) => {
    if(isWebFileLocation(target)) {
      const key = `wf:${JSON.stringify(target)}`;
      const cached = cache.get(key);
      if(cached !== undefined) return cached;
      const value = track(() => getWebFileDownloadOptions(target), undefined);
      if(value !== undefined && config.cacheTtlMs > 0) cache.set(key, value);
      return value;
    }
    if(isWebDocument(target)) return track(() => getWebDocumentDownloadOptions(target), undefined);
    return undefined;
  };

  return {
    getWebFileDownloadOptions(location) {
      return track(() => getWebFileDownloadOptions(location), undefined);
    },
    isWebFileLocation(location) {
      return !!track(() => isWebFileLocation(location), false);
    },
    getWebDocumentDownloadOptions(webDocument) {
      return track(() => getWebDocumentDownloadOptions(webDocument), undefined);
    },
    isWebDocument(webDocument) {
      return !!track(() => isWebDocument(webDocument), false);
    },
    resolveDownloadOptions,
    getStats() {
      return {calls, errors, lastError, cache: cache.stats()};
    },
    clearCache() {
      cache.clear();
    },
    isAvailable() {
      return true;
    },
    dispose() {
      cache.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.downloads — file.downloads                                              */
/* -------------------------------------------------------------------------- */

export type DownloadsConfig = {
  maxConcurrent: number;
  historyLimit: number;
  persistHistory: boolean;
  historyKey: string;
  dedupe: boolean;
};

export function normalizeDownloadsConfig(config: Record<string, any> = {}): DownloadsConfig {
  return {
    maxConcurrent: toInt(config.maxConcurrent, 2, 1, 8),
    historyLimit: toInt(config.historyLimit, 20, 0, 200),
    persistHistory: toBoolean(config.persistHistory, true),
    historyKey: typeof config.historyKey === 'string' && config.historyKey ? config.historyKey : 'tweb.domain.downloads.history',
    dedupe: toBoolean(config.dedupe, true)
  };
}

function mediaKey(media: any, options: Record<string, any> = {}): string {
  if(typeof media === 'string') return `url:${media}`;
  const id = media?.id ?? media?.document_id ?? media?.photo_id ?? media?.file_reference?.length ?? 'media';
  return `${media?._ ?? 'media'}:${String(id)}:${options.fileName ?? media?.file_name ?? ''}`;
}

export function createDownloadsDomain(deps: FineFilesDeps): FileDownloadsService & {dispose(): void} {
  const config = normalizeDownloadsConfig(deps.config);
  const now = deps.now ?? Date.now;
  const limiter = createConcurrencyLimiter(config.maxConcurrent);
  const storageApi = getLocalStorageApi(deps.storage);
  const active = new Map<string, {key: string; startedAt: number; promise?: Promise<any>}>();
  let history: any[] = [];
  let historyLoaded = false;
  let total = 0;
  let failed = 0;
  let lastError: string | undefined;

  const loadHistory = () => {
    if(historyLoaded) return;
    historyLoaded = true;
    if(!config.persistHistory || config.historyLimit <= 0) return;
    history = readPersistedList<any>(storageApi, config.historyKey, config.historyLimit)
    .filter((entry) => entry && typeof entry === 'object' && typeof entry.key === 'string');
  };

  const pushHistory = (entry: any) => {
    if(config.historyLimit <= 0) return;
    loadHistory();
    history = [entry, ...history.filter((item) => item.key !== entry.key)].slice(0, config.historyLimit);
    if(config.persistHistory) writePersistedList(storageApi, config.historyKey, history, config.historyLimit);
  };

  const resolveFiles = () => {
    if(deps.files) {
      try {
        if(typeof deps.files.isAvailable !== 'function' || deps.files.isAvailable()) return deps.files;
      } catch {}
    }
    return getManager(deps.getRootScope, 'apiFileManager');
  };

  const invoke = async(key: string, media: any, options: Record<string, any>, mode: 'download' | 'disc') => {
    const files = resolveFiles();
    const startedAt = now();
    safeEmit(deps.emit, 'session/download-started', {key, at: startedAt});
    if(!files) {
      failed++;
      lastError = 'files-unavailable';
      const entry = {key, at: startedAt, ok: false, error: lastError};
      pushHistory(entry);
      safeEmit(deps.emit, 'session/download-failed', entry);
      return {ok: false, error: lastError};
    }
    try {
      const result = mode === 'disc' ?
        await safeCall(files, 'downloadToDisc', [options]) :
        (typeof files.downloadMedia === 'function' ?
          await files.downloadMedia({...options, media}) :
          await safeCall(files, 'download', [{...options, media}]));
      const finishedAt = now();
      const entry = {key, at: finishedAt, startedAt, ok: true};
      pushHistory(entry);
      safeEmit(deps.emit, 'session/download-finished', entry);
      return result ?? entry;
    } catch(error) {
      failed++;
      lastError = errorMessage(error);
      const entry = {key, at: now(), startedAt, ok: false, error: lastError};
      pushHistory(entry);
      safeEmit(deps.emit, 'session/download-failed', entry);
      return {ok: false, error: lastError};
    }
  };

  const run = (media: any, options: Record<string, any> = {}) => {
    total++;
    const key = mediaKey(media, options);
    if(config.dedupe && active.has(key)) return active.get(key)!.promise;
    const task = {key, startedAt: now()} as {key: string; startedAt: number; promise?: Promise<any>};
    active.set(key, task);
    task.promise = limiter.run(() => invoke(key, media, options, 'download')).finally(() => {
      if(active.get(key) === task) active.delete(key);
    });
    return task.promise;
  };

  return {
    download(media, options = {}) {
      return run(media, options);
    },
    enqueue(media, options = {}) {
      total++;
      const key = mediaKey(media, options);
      const task = {key, startedAt: now()} as {key: string; startedAt: number; promise?: Promise<any>};
      active.set(key, task);
      task.promise = limiter.run(() => invoke(key, media, options, 'download')).finally(() => {
        if(active.get(key) === task) active.delete(key);
      });
      task.promise.catch(() => {});
      return {key, queued: true};
    },
    downloadToDisc(options = {}) {
      total++;
      const key = mediaKey(options.media ?? options.url ?? options, options);
      return limiter.run(() => invoke(key, options.media ?? options.url ?? options, options, 'disc'));
    },
    cancel(key) {
      const normalized = typeof key === 'string' ? key : mediaKey(key);
      const task = active.get(normalized);
      if(!task) return false;
      active.delete(normalized);
      const files = resolveFiles();
      if(files && typeof files.cancelDownload === 'function') {
        try {
          files.cancelDownload(normalized);
        } catch {}
      }
      return true;
    },
    isDownloading(key) {
      const normalized = typeof key === 'string' ? key : mediaKey(key);
      if(active.has(normalized)) return true;
      const files = resolveFiles();
      return !!(files && typeof files.isDownloading === 'function' && files.isDownloading(normalized));
    },
    getActive() {
      return [...active.values()].map((task) => ({key: task.key, startedAt: task.startedAt}));
    },
    getHistory(limit) {
      loadHistory();
      return typeof limit === 'number' ? history.slice(0, Math.max(0, limit)) : [...history];
    },
    clearHistory() {
      history = [];
      historyLoaded = true;
      if(config.persistHistory) storageApi.remove(config.historyKey);
      return true;
    },
    getStats() {
      loadHistory();
      return {total, failed, lastError, active: active.size, queued: limiter.queued, history: history.length};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      active.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.uploads — file.uploads                                                  */
/* -------------------------------------------------------------------------- */

export type UploadsConfig = {
  maxConcurrent: number;
  historyLimit: number;
  persistHistory: boolean;
  historyKey: string;
};

export function normalizeUploadsConfig(config: Record<string, any> = {}): UploadsConfig {
  return {
    maxConcurrent: toInt(config.maxConcurrent, 2, 1, 8),
    historyLimit: toInt(config.historyLimit, 20, 0, 200),
    persistHistory: toBoolean(config.persistHistory, true),
    historyKey: typeof config.historyKey === 'string' && config.historyKey ? config.historyKey : 'tweb.domain.uploads.history'
  };
}

function uploadKey(options: Record<string, any>): string {
  return String(options?.fileId ?? options?.id ?? options?.fileName ?? options?.name ?? options?.file?.name ?? 'upload');
}

export function createUploadsDomain(deps: FineFilesDeps): FileUploadsService & {dispose(): void} {
  const config = normalizeUploadsConfig(deps.config);
  const now = deps.now ?? Date.now;
  const limiter = createConcurrencyLimiter(config.maxConcurrent);
  const storageApi = getLocalStorageApi(deps.storage);
  const active = new Map<string, {key: string; startedAt: number; options: Record<string, any>; promise?: Promise<any>}>();
  const lastFailed = new Map<string, {options: Record<string, any>; error: string}>();
  let history: any[] = [];
  let historyLoaded = false;
  let total = 0;
  let failed = 0;
  let lastError: string | undefined;

  const loadHistory = () => {
    if(historyLoaded) return;
    historyLoaded = true;
    if(!config.persistHistory || config.historyLimit <= 0) return;
    history = readPersistedList<any>(storageApi, config.historyKey, config.historyLimit)
    .filter((entry) => entry && typeof entry === 'object' && typeof entry.key === 'string');
  };

  const pushHistory = (entry: any) => {
    if(config.historyLimit <= 0) return;
    loadHistory();
    history = [entry, ...history.filter((item) => item.key !== entry.key)].slice(0, config.historyLimit);
    if(config.persistHistory) writePersistedList(storageApi, config.historyKey, history, config.historyLimit);
  };

  const resolveFiles = () => {
    if(deps.files) {
      try {
        if(typeof deps.files.isAvailable !== 'function' || deps.files.isAvailable()) return deps.files;
      } catch {}
    }
    return getManager(deps.getRootScope, 'apiFileManager');
  };

  const invoke = async(key: string, options: Record<string, any>) => {
    const files = resolveFiles();
    const startedAt = now();
    safeEmit(deps.emit, 'session/upload-started', {key, at: startedAt});
    if(!files || typeof files.upload !== 'function') {
      failed++;
      lastError = 'files-unavailable';
      lastFailed.set(key, {options, error: lastError});
      const entry = {key, at: startedAt, ok: false, error: lastError};
      pushHistory(entry);
      safeEmit(deps.emit, 'session/upload-failed', entry);
      return {ok: false, error: lastError};
    }
    try {
      const result = await files.upload(options);
      lastFailed.delete(key);
      const entry = {key, at: now(), startedAt, ok: true};
      pushHistory(entry);
      safeEmit(deps.emit, 'session/upload-finished', entry);
      return result ?? entry;
    } catch(error) {
      failed++;
      lastError = errorMessage(error);
      lastFailed.set(key, {options, error: lastError});
      const entry = {key, at: now(), startedAt, ok: false, error: lastError};
      pushHistory(entry);
      safeEmit(deps.emit, 'session/upload-failed', entry);
      return {ok: false, error: lastError};
    }
  };

  const enqueueInternal = (options: Record<string, any>) => {
    total++;
    const key = uploadKey(options);
    const task = {key, startedAt: now(), options} as {key: string; startedAt: number; options: Record<string, any>; promise?: Promise<any>};
    active.set(key, task);
    task.promise = limiter.run(() => invoke(key, options)).finally(() => {
      if(active.get(key) === task) active.delete(key);
    });
    return task;
  };

  return {
    upload(options) {
      return enqueueInternal(options).promise;
    },
    enqueue(options) {
      const task = enqueueInternal(options);
      task.promise.catch(() => {});
      return {key: task.key, queued: true};
    },
    cancel(key) {
      const normalized = String(key);
      const task = active.get(normalized);
      if(!task) return false;
      active.delete(normalized);
      const files = resolveFiles();
      if(files && typeof files.cancelUpload === 'function') {
        try {
          files.cancelUpload(normalized);
        } catch {}
      }
      return true;
    },
    retry(key) {
      const normalized = String(key);
      const failedTask = lastFailed.get(normalized);
      if(!failedTask) return Promise.resolve({ok: false, error: 'nothing-to-retry'});
      return enqueueInternal(failedTask.options).promise;
    },
    getActive() {
      return [...active.values()].map((task) => ({key: task.key, startedAt: task.startedAt}));
    },
    getHistory(limit) {
      loadHistory();
      return typeof limit === 'number' ? history.slice(0, Math.max(0, limit)) : [...history];
    },
    clearHistory() {
      history = [];
      historyLoaded = true;
      if(config.persistHistory) storageApi.remove(config.historyKey);
      return true;
    },
    getStats() {
      loadHistory();
      return {total, failed, lastError, active: active.size, queued: limiter.queued, history: history.length};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      active.clear();
    }
  };
}

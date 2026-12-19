/*
 * Service Definition: media download/cache (`media.cache`).
 *
 * P3a domain service over `app.files` plus tweb's existing document/photo
 * download-option helpers. It adds an LRU/TTL cache of download results,
 * in-flight deduplication, concurrency limiting and a persisted recent list.
 */

import type {MaybePromise} from './common';

export const MEDIA_CACHE = 'media.cache' as const;

export interface MediaCacheService {
  /** Resolve a media key and normalized download options without hitting the network. */
  planDownload(media: any, options?: Record<string, any>): any;
  /** Download via `app.files`, reusing cached results / in-flight work when possible. */
  download(media: any, options?: Record<string, any>): MaybePromise<any>;
  /** Preload a list of media items through the concurrency limiter. */
  preload(medias: any[], options?: Record<string, any>): MaybePromise<any[]>;
  getCached(key: any): any;
  putCached(key: any, value: any): boolean;
  invalidate(key?: any): boolean;
  clearCache(): void;
  getCacheStats(): Record<string, any>;
  getRecent(limit?: number): any[];
  getManager(): any;
  isAvailable(): boolean;
}

export const mediaServiceDefinition = {
  token: MEDIA_CACHE,
  pluginId: 'svc.media',
  visibility: 'trusted' as const,
  inject: ['app.files', 'app.storage'] as string[],
  methods: [
    'planDownload', 'download', 'preload', 'getCached', 'putCached',
    'invalidate', 'clearCache', 'getCacheStats', 'getRecent', 'getManager', 'isAvailable'
  ] as const
};

declare module 'cordis' {
  interface Context {
    'media.cache': MediaCacheService;
  }
}

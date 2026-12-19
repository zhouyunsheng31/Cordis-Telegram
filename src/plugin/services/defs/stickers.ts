/*
 * Service Definition: stickers / emoji (`sticker.sets`).
 *
 * P3a domain service over `appStickersManager` / `appEmojiManager` /
 * `appGifsManager` with real set-type/input helpers, cached set lookups,
 * persisted recent/favourite stickers and emoji/custom-emoji search.
 */

import type {MaybePromise} from './common';

export const STICKER_SETS = 'sticker.sets' as const;

export interface StickerSetsService {
  getSetType(set: any): 'stickers' | 'emojis' | 'masks';
  isSetAdded(set: any): boolean;
  getSetInput(target: any): any;
  getSet(target: any, options?: Record<string, any>): MaybePromise<any>;
  toggleSet(set: any): MaybePromise<any>;
  searchSets(query: string, options?: Record<string, any>): MaybePromise<any[]>;
  searchStickers(query: string): MaybePromise<any[]>;
  searchEmojis(query: string, options?: Record<string, any>): MaybePromise<any[]>;
  recordRecent(docOrId: any): boolean;
  getRecent(limit?: number): any[];
  clearRecent(): MaybePromise<any>;
  toggleFavorite(docId: any): MaybePromise<boolean>;
  isFavorite(docId: any): boolean;
  getFavorites(limit?: number): any[];
  getStickeredMedia(media: any): any;
  extractCustomEmojiIds(message: any): any[];
  getStats(): Record<string, any>;
  getManager(): any;
  isAvailable(): boolean;
}

export const stickersServiceDefinition = {
  token: STICKER_SETS,
  pluginId: 'svc.stickers',
  visibility: 'trusted' as const,
  inject: ['app.settings', 'app.storage'] as string[],
  methods: [
    'getSetType', 'isSetAdded', 'getSetInput', 'getSet', 'toggleSet',
    'searchSets', 'searchStickers', 'searchEmojis', 'recordRecent', 'getRecent',
    'clearRecent', 'toggleFavorite', 'isFavorite', 'getFavorites',
    'getStickeredMedia', 'extractCustomEmojiIds', 'getStats', 'getManager', 'isAvailable'
  ] as const
};

declare module 'cordis' {
  interface Context {
    'sticker.sets': StickerSetsService;
  }
}

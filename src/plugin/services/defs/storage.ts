/*
 * Service Definition: storage (`app.storage`).
 *
 * Local/session storage abstraction. No rootScope access; safe to use before
 * the Telegram app has booted or while another service is pending.
 */

import type {MaybePromise} from './common';

export const APP_STORAGE = 'app.storage' as const;

export type StorageApi = {
  get(key: string, fallback?: any): any;
  set(key: string, value: any): boolean;
  remove(key: string): boolean;
  getJSON(key: string, fallback?: any): any;
  setJSON(key: string, value: any): boolean;
};

export interface StorageService extends StorageApi {
  /** `localStorage` wrapper (same as the top-level methods). */
  local: StorageApi;
  /** `sessionStorage` wrapper. */
  session: StorageApi;
  isAvailable(): boolean;
}

export const storageServiceDefinition = {
  token: APP_STORAGE,
  pluginId: 'svc.storage',
  visibility: 'trusted' as const,
  inject: [] as string[],
  methods: ['get', 'set', 'remove', 'getJSON', 'setJSON', 'local', 'session', 'isAvailable'] as const
};

declare module 'cordis' {
  interface Context {
    'app.storage': StorageService;
  }
}

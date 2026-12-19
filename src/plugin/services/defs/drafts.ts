/*
 * Service Definition: drafts (`msg.drafts`).
 *
 * P3a domain service over `appDraftsManager` plus draftsAreEqual: local draft
 * cache keyed by peer/thread, change detection, length cap, debounced flush
 * into the manager and persistence across reloads.
 */

import type {MaybePromise} from './common';

export const MSG_DRAFTS = 'msg.drafts' as const;

export interface DraftsService {
  getDraft(peerId: any, threadId?: number): any;
  setDraft(peerId: any, threadId: number, draft: any): Record<string, any>;
  clearDraft(peerId: any, threadId?: number): Record<string, any>;
  listDrafts(): Array<Record<string, any>>;
  flush(peerId: any, threadId?: number): MaybePromise<Record<string, any>>;
  flushAll(): MaybePromise<Record<string, any>>;
  loadPersisted(): number;
  getStats(): Record<string, any>;
  clearAll(): MaybePromise<any>;
  getManager(): any;
  isAvailable(): boolean;
}

export const draftsServiceDefinition = {
  token: MSG_DRAFTS,
  pluginId: 'svc.drafts',
  visibility: 'trusted' as const,
  inject: ['app.messages', 'app.storage'] as string[],
  methods: [
    'getDraft', 'setDraft', 'clearDraft', 'listDrafts', 'flush', 'flushAll',
    'loadPersisted', 'getStats', 'clearAll', 'getManager', 'isAvailable'
  ] as const
};

declare module 'cordis' {
  interface Context {
    'msg.drafts': DraftsService;
  }
}

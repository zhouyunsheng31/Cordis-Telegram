/*
 * Service Definition: stories (`stories.core`).
 *
 * P3a domain service over `appStoriesManager` plus tweb's story helpers:
 * privacy type/link/copy-link/poll eligibility, cached story snapshots and a
 * persisted seen registry for unread tracking.
 */

import type {MaybePromise} from './common';

export const STORIES_CORE = 'stories.core' as const;

export interface StoriesCoreService {
  getStories(peerId: any): MaybePromise<any>;
  getCachedStory(peerId: any, storyId: any): any;
  cacheStory(peerId: any, story: any): boolean;
  markSeen(peerId: any, storyId: any): boolean;
  isSeen(peerId: any, storyId: any): boolean;
  getUnreadIds(peerId: any, stories?: any[]): any[];
  getPrivacyType(story: any): any;
  getStoryLink(peerId: any, storyId: any, peer?: any): MaybePromise<any>;
  canCopyStoryLink(story: any, peer: any): boolean;
  canPollPeer(peer: any): boolean;
  readStories(peerId: any, maxId: any): MaybePromise<any>;
  clearSeen(peerId?: any): boolean;
  getStats(): Record<string, any>;
  getManager(): any;
  isAvailable(): boolean;
}

export const storiesServiceDefinition = {
  token: STORIES_CORE,
  pluginId: 'svc.stories',
  visibility: 'trusted' as const,
  inject: ['app.users', 'app.storage'] as string[],
  methods: [
    'getStories', 'getCachedStory', 'cacheStory', 'markSeen', 'isSeen',
    'getUnreadIds', 'getPrivacyType', 'getStoryLink', 'canCopyStoryLink',
    'canPollPeer', 'readStories', 'clearSeen', 'getStats', 'getManager', 'isAvailable'
  ] as const
};

declare module 'cordis' {
  interface Context {
    'stories.core': StoriesCoreService;
  }
}

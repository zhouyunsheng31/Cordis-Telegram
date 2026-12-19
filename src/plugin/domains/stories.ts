/*
 * P3a domain service: stories (`stories.core`, plugin `svc.stories`).
 *
 * Wraps `appStoriesManager` and reuses tweb's story helpers:
 *  - getStoryPrivacyType for public/close/contacts/selected classification;
 *  - makeStoryLink / canCopyStoryLink for link generation and copyability;
 *  - canPollPeerStories for story-poll eligibility;
 * and adds a TTL story-snapshot cache plus a persisted per-peer seen registry
 * for local unread tracking.
 */

import getStoryPrivacyType, {type StoryPrivacyType} from '@appManagers/utils/stories/privacyType';
import {makeStoryLink, canCopyStoryLink as canCopyStoryLinkHelper} from '@appManagers/utils/stories/storyLink';
import canPollPeerStories from '@appManagers/utils/stories/canPollPeerStories';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import type {StoriesCoreService} from '../services/defs/stories';
import {
  getLocalStorageApi,
  getManager,
  LruTtlCache,
  safeCall,
  safeEmit,
  toInt,
  type DomainDeps
} from './shared';

export const STORIES_SEEN_STORAGE_KEY = 'tweb.domain.stories.seen';

export type StoriesConfig = {
  cacheLimit: number;
  cacheTtlMs: number;
  maxSeenPerPeer: number;
  seenKey: string;
  storiesExportNoPublicLink: boolean;
};

export function normalizeStoriesConfig(config: Record<string, any> = {}): StoriesConfig {
  return {
    cacheLimit: toInt(config.cacheLimit, 100, 0, 1000),
    cacheTtlMs: toInt(config.cacheTtlMs, 10 * 60 * 1000, 0, 24 * 60 * 60 * 1000),
    maxSeenPerPeer: toInt(config.maxSeenPerPeer, 200, 1, 1000),
    seenKey: typeof config.seenKey === 'string' && config.seenKey ? config.seenKey : STORIES_SEEN_STORAGE_KEY,
    storiesExportNoPublicLink: config.storiesExportNoPublicLink === true
  };
}

function peerKey(peerId: any): string {
  return String(peerId);
}

function storyKey(peerId: any, storyId: any): string {
  return `${peerId}:${storyId}`;
}

function storyIdOf(story: any): any {
  if(story === undefined || story === null) return undefined;
  if(typeof story === 'object') return story.id ?? story.storyId ?? story.story_id;
  return story;
}

function extractStoryList(stories: any): any[] {
  if(!stories) return [];
  if(Array.isArray(stories)) return stories;
  if(Array.isArray(stories.stories)) return stories.stories;
  if(Array.isArray(stories.items)) return stories.items;
  if(Array.isArray(stories.storyItems)) return stories.storyItems;
  return [];
}

export function createStoriesDomain(deps: DomainDeps): StoriesCoreService & {dispose(): void} {
  const config = normalizeStoriesConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.cacheLimit, config.cacheTtlMs, now);
  const storageApi = getLocalStorageApi(deps.storage);
  let seen: Record<string, any[]> = {};
  let seenLoaded = false;
  let errors = 0;
  let lastError: string | undefined;
  let reads = 0;

  const getStoriesManager = () => getManager(deps.getRootScope, 'appStoriesManager');
  const getUsersManager = () => getManager(deps.getRootScope, 'appUsersManager');

  const loadSeen = () => {
    if(seenLoaded) return;
    seenLoaded = true;
    const raw = storageApi.getJSON(config.seenKey, {});
    if(raw && typeof raw === 'object') {
      const source = raw.seen && typeof raw.seen === 'object' ? raw.seen : raw;
      const next: Record<string, any[]> = {};
      for(const [key, ids] of Object.entries(source)) {
        if(!Array.isArray(ids)) continue;
        next[key] = ids.slice(0, config.maxSeenPerPeer);
      }
      seen = next;
    }
  };

  const saveSeen = () => {
    storageApi.setJSON(config.seenKey, {seen});
  };

  const getCachedStory = (peerId: any, storyId: any) => {
    if(peerId === undefined || storyId === undefined) return undefined;
    return cache.get(storyKey(peerId, storyId));
  };

  const cacheStory = (peerId: any, story: any) => {
    const id = storyIdOf(story);
    if(peerId === undefined || id === undefined) return false;
    return cache.set(storyKey(peerId, id), story);
  };

  const markSeen = (peerId: any, storyId: any) => {
    if(peerId === undefined || storyId === undefined) return false;
    loadSeen();
    const key = peerKey(peerId);
    const list = seen[key] ?? [];
    const existing = list.findIndex((id) => String(id) === String(storyId));
    const next = existing === -1 ? [...list, storyId] : list;
    seen[key] = next.slice(-config.maxSeenPerPeer);
    saveSeen();
    safeEmit(deps.emit, 'session/stories-seen', {peerId, storyId});
    return true;
  };

  const isSeen = (peerId: any, storyId: any) => {
    if(peerId === undefined || storyId === undefined) return false;
    loadSeen();
    const list = seen[peerKey(peerId)] ?? [];
    return list.some((id) => String(id) === String(storyId));
  };

  const getUnreadIds = (peerId: any, stories?: any[]) => {
    let list = extractStoryList(stories);
    if(!list.length && stories === undefined && peerId !== undefined) {
      // fall back to cached story snapshots for this peer
      for(const key of cache.keys()) {
        if(!key.startsWith(`${peerId}:`)) continue;
        const story = cache.peek(key);
        if(story) list.push(story);
      }
    }
    const ids: any[] = [];
    for(const story of list) {
      const id = storyIdOf(story);
      if(id === undefined) continue;
      if(!isSeen(peerId, id)) ids.push(id);
    }
    if(ids.every((id) => Number.isFinite(Number(id)))) {
      ids.sort((a, b) => Number(a) - Number(b));
    }
    return ids;
  };

  const getPrivacyType = (story: any): StoryPrivacyType | undefined => {
    try {
      return getStoryPrivacyType({...story, pFlags: story?.pFlags ?? {}} as any);
    } catch {
      return undefined;
    }
  };

  const getStoryLink = async (peerId: any, storyId: any, peer?: any) => {
    const manager = getStoriesManager();
    if(manager && typeof manager.getStoryLink === 'function') {
      try {
        const link = await safeCall(manager, 'getStoryLink', [peerId, storyId]);
        if(typeof link === 'string' && link) return link;
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
    let resolvedPeer = peer;
    if(!resolvedPeer && peerId !== undefined) {
      const users = getUsersManager();
      if(users && typeof users.getUser === 'function') {
        resolvedPeer = safeCall(users, 'getUser', [peerId]);
      }
    }
    const usernames = resolvedPeer ? getPeerActiveUsernames(resolvedPeer) : [];
    const username = usernames?.[0];
    return username ? makeStoryLink(username, storyId) : undefined;
  };

  const canCopyStoryLink = (story: any, peer: any) => {
    try {
      return canCopyStoryLinkHelper(story, peer, {
        stories_export_nopublic_link: config.storiesExportNoPublicLink
      } as any);
    } catch {
      return false;
    }
  };

  const canPollPeer = (peer: any) => {
    try {
      return !!canPollPeerStories(peer);
    } catch {
      return false;
    }
  };

  const getStories = async (peerId: any) => {
    const manager = getStoriesManager();
    if(!manager || typeof manager.getPeerStories !== 'function') return undefined;
    try {
      const result = await safeCall(manager, 'getPeerStories', [peerId]);
      const list = extractStoryList(result);
      for(const story of list) cacheStory(peerId, story);
      return result;
    } catch(error) {
      errors++;
      lastError = error instanceof Error ? error.message : String(error);
      return undefined;
    }
  };

  const readStories = async (peerId: any, maxId: any) => {
    reads++;
    const manager = getStoriesManager();
    const cachedIds: any[] = [];
    for(const key of cache.keys()) {
      if(!key.startsWith(`${peerId}:`)) continue;
      const story = cache.peek(key);
      const id = storyIdOf(story);
      if(id !== undefined && (maxId === undefined || Number(id) <= Number(maxId))) cachedIds.push(id);
    }
    if(maxId !== undefined) cachedIds.push(maxId);
    for(const id of cachedIds) markSeen(peerId, id);
    if(manager && typeof manager.readStories === 'function') {
      try {
        const result = await safeCall(manager, 'readStories', [peerId, maxId]);
        safeEmit(deps.emit, 'session/stories-read', {peerId, maxId});
        return result;
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
    return undefined;
  };

  const clearSeen = (peerId?: any) => {
    loadSeen();
    if(peerId === undefined) {
      const had = Object.keys(seen).length > 0;
      seen = {};
      saveSeen();
      return had;
    }
    const key = peerKey(peerId);
    if(!(key in seen)) return false;
    delete seen[key];
    saveSeen();
    return true;
  };

  const service: StoriesCoreService & {dispose(): void} = {
    getStories,
    getCachedStory,
    cacheStory,
    markSeen,
    isSeen,
    getUnreadIds,
    getPrivacyType,
    getStoryLink,
    canCopyStoryLink,
    canPollPeer,
    readStories,
    clearSeen,
    getStats() {
      loadSeen();
      let seenCount = 0;
      let seenPeers = 0;
      for(const ids of Object.values(seen)) {
        seenPeers++;
        seenCount += ids.length;
      }
      return {
        ...cache.stats(),
        seenPeers,
        seenCount,
        reads,
        errors,
        lastError,
        maxSeenPerPeer: config.maxSeenPerPeer
      };
    },
    getManager() {
      return getStoriesManager();
    },
    isAvailable() {
      return !!getStoriesManager();
    },
    dispose() {
      cache.clear();
      saveSeen();
    }
  };

  return service;
}

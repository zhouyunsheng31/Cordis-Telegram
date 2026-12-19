/*
 * P5a fine domain services: chats / communities / peers / dialogs / users.
 *
 * Thin, real service layers over tweb's existing pure helpers for chat
 * rights, participant predicates, community classification, peer id/color
 * helpers, dialog key structure and contact sorting. Each adds a bounded
 * cache or classification store and degrades safely on unexpected input.
 */

import hasRights from '@appManagers/utils/chats/hasRights';
import {isParticipantAdmin, isParticipantCreator} from '@appManagers/utils/chats/isParticipantAdmin';
import {isBannedParticipant, isMemberParticipant} from '@appManagers/utils/chats/isBannedParticipant';
import getParticipantRank from '@appManagers/utils/chats/getParticipantRank';
import getParticipantPeerId from '@appManagers/utils/chats/getParticipantPeerId';
import canEditAdmin from '@appManagers/utils/chats/canEditAdmin';
import canOpenAdminEditor from '@appManagers/utils/chats/canOpenAdminEditor';
import getChatMembershipAction from '@appManagers/utils/chats/getChatMembershipAction';
import combineParticipantBannedRights from '@appManagers/utils/chats/combineParticipantBannedRights';
import removeChatBannedRightsFromParticipant from '@appManagers/utils/chats/removeChatBannedRightsFromParticipant';
import filterParticipantsByQuery from '@appManagers/utils/chats/filterParticipantsByQuery';
import getParticipantsCount from '@appManagers/utils/chats/getParticipantsCount';
import getGroupStickerSet from '@appManagers/utils/chats/getGroupStickerSet';
import canClearHistory from '@appManagers/utils/chats/canClearHistory';
import {getMemberTagRole, MEMBER_TAG_MAX_LENGTH, cleanMemberTag} from '@appManagers/utils/chats/memberTag';
import isCommunity from '@appManagers/utils/communities/isCommunity';
import isCollapsedCommunity from '@appManagers/utils/communities/isCollapsedCommunity';
import getLinkedCommunityId from '@appManagers/utils/communities/getLinkedCommunityId';
import canRemoveCommunityPeer from '@appManagers/utils/communities/canRemovePeer';
import {getCommunityAddMode} from '@appManagers/utils/communities/communityAddMode';
import {isCommunityLinkedPeerJoined} from '@appManagers/utils/communities/getCommunityLinkedPeerKind';
import isCommunityAdminCandidate from '@appManagers/utils/communities/isAdminCandidate';
import getPeerId, {getPeerIdWithSelf} from '@appManagers/utils/peers/getPeerId';
import getPeerChannelId from '@appManagers/utils/peers/getPeerChannelId';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import getPeerEditableUsername from '@appManagers/utils/peers/getPeerEditableUsername';
import getPeerPhoto from '@appManagers/utils/peers/getPeerPhoto';
import isAnyChat from '@appManagers/utils/peers/isAnyChat';
import isUser from '@appManagers/utils/peers/isUser';
import isCollectibleUsername from '@appManagers/utils/peers/isCollectibleUsername';
import isPeerRestricted from '@appManagers/utils/peers/isPeerRestricted';
import isSuspiciousPeer from '@appManagers/utils/peers/isSuspiciousPeer';
import getChatMigratedTo from '@appManagers/utils/peers/getChatMigratedTo';
import {getPeerColorIndexById, getFakeUserIdForJustName} from '@appManagers/utils/peers/getPeerColorById';
import getAutoDeleteUnavailablePeerIds from '@appManagers/utils/peers/getAutoDeleteUnavailablePeerIds';
import {DialogColors} from '@appManagers/utils/peers/dialogColors';
import getDialogKey from '@appManagers/utils/dialogs/getDialogKey';
import getDialogIndex from '@appManagers/utils/dialogs/getDialogIndex';
import getDialogIndexKey from '@appManagers/utils/dialogs/getDialogIndexKey';
import getDialogThreadId from '@appManagers/utils/dialogs/getDialogThreadId';
import {isDialog} from '@appManagers/utils/dialogs/isDialog';
import isArchivedDialog from '@appManagers/utils/dialogs/isArchivedDialog';
import getFolderTabsOrder from '@appManagers/utils/dialogs/getFolderTabsOrder';
import getFolderPinLimitType from '@appManagers/utils/dialogs/getFolderPinLimitType';
import movePinnedKey from '@appManagers/utils/dialogs/movePinnedKey';
import canSendToUser from '@appManagers/utils/users/canSendToUser';
import getUserStatusForSort from '@appManagers/utils/users/getUserStatusForSort';
import sortContacts, {getUserSortName, getNameSortKey, getNameSortSection, NON_LETTER_SECTION} from '@appManagers/utils/users/sortContacts';
import type {
  ChatCommunitiesService,
  ChatRightsService,
  DialogUtilsService,
  PeerUtilsService,
  UserUtilsService
} from '../../services/defs/fine';
import {LruTtlCache, getManager, safeCall, toBoolean, toInt, type DomainDeps} from '../shared';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/* -------------------------------------------------------------------------- */
/* svc.chat-rights — chat.rights                                               */
/* -------------------------------------------------------------------------- */

export type ChatRightsConfig = {cacheTtlMs: number; maxCacheEntries: number};

export function normalizeChatRightsConfig(config: Record<string, any> = {}): ChatRightsConfig {
  return {
    cacheTtlMs: toInt(config.cacheTtlMs, 30 * 1000, 0, 60 * 60 * 1000),
    maxCacheEntries: toInt(config.maxCacheEntries, 128, 0, 2048)
  };
}

export function createChatRightsDomain(deps: DomainDeps): ChatRightsService & {dispose(): void} {
  const config = normalizeChatRightsConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, boolean>(config.maxCacheEntries, config.cacheTtlMs, now);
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

  const cachedRights = (chat: any, action: any, rights?: any, isThread?: boolean, defaultBansLifted?: boolean) => {
    const key = `${chat?.id ?? chat?._ ?? 'chat'}|${String(action)}|${rights ? (rights.pFlags ? Object.keys(rights.pFlags).sort().join(',') : rights._ ?? 'r') : 'self'}|${isThread ? 1 : 0}|${defaultBansLifted ? 1 : 0}`;
    const hit = cache.get(key);
    if(hit !== undefined) return hit;
    const result = track(() => !!hasRights(chat, action, rights, isThread, defaultBansLifted), false);
    if(config.cacheTtlMs > 0) cache.set(key, result);
    return result;
  };

  return {
    hasRights(chat, action, rights, isThread, defaultBansLifted) {
      return cachedRights(chat, action, rights, isThread, defaultBansLifted);
    },
    isParticipantAdmin(participant) {
      return !!track(() => isParticipantAdmin(participant), false);
    },
    isParticipantCreator(participant) {
      return !!track(() => isParticipantCreator(participant), false);
    },
    isBannedParticipant(participant) {
      return !!track(() => isBannedParticipant(participant), false);
    },
    isMemberParticipant(participant) {
      return !!track(() => isMemberParticipant(participant), false);
    },
    getParticipantRank(participant) {
      return track(() => getParticipantRank(participant), undefined);
    },
    getParticipantPeerId(participant) {
      return track(() => getParticipantPeerId(participant), undefined);
    },
    canEditAdmin(chat, participant, myId) {
      return !!track(() => canEditAdmin(chat, participant, myId), false);
    },
    canOpenAdminEditor(chat, participantMissing) {
      return !!track(() => canOpenAdminEditor(chat, participantMissing), false);
    },
    getChatMembershipAction(chat) {
      return track(() => getChatMembershipAction(chat), undefined);
    },
    combineParticipantBannedRights(chat, rights) {
      return track(() => combineParticipantBannedRights(chat, rights), rights);
    },
    removeChatBannedRightsFromParticipant(chat, rights) {
      return track(() => removeChatBannedRightsFromParticipant(chat, rights), rights);
    },
    filterParticipantsByQuery(participants, query, ...rest) {
      if(!Array.isArray(participants)) return [];
      return track(() => (filterParticipantsByQuery as any)(participants, query, ...rest), []);
    },
    getParticipantsCount(chatFull) {
      return track(() => getParticipantsCount(chatFull), 0) || 0;
    },
    getGroupStickerSet(chatFull, isEmoji) {
      return track(() => getGroupStickerSet(chatFull, isEmoji), undefined);
    },
    canClearHistory(peer) {
      return !!track(() => canClearHistory(peer), false);
    },
    getMemberTagRole(participant) {
      return track(() => getMemberTagRole(participant), 'member');
    },
    getStats() {
      return {calls, errors, lastError, cache: cache.stats(), memberTagMaxLength: MEMBER_TAG_MAX_LENGTH};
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
/* svc.communities — chat.communities                                          */
/* -------------------------------------------------------------------------- */

export type CommunitiesConfig = {cacheTtlMs: number; maxCacheEntries: number};

export function normalizeCommunitiesConfig(config: Record<string, any> = {}): CommunitiesConfig {
  return {
    cacheTtlMs: toInt(config.cacheTtlMs, 60 * 1000, 0, 60 * 60 * 1000),
    maxCacheEntries: toInt(config.maxCacheEntries, 128, 0, 2048)
  };
}

export function createCommunitiesDomain(deps: DomainDeps): ChatCommunitiesService & {dispose(): void} {
  const config = normalizeCommunitiesConfig(deps.config);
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

  const classify = (peer: any) => {
    const key = `${peer?._ ?? 'peer'}:${peer?.id ?? peer?.peerId ?? ''}`;
    const hit = cache.get(key);
    if(hit !== undefined) return hit;
    const value = {
      isCommunity: !!track(() => isCommunity(peer), false),
      isCollapsed: !!track(() => isCollapsedCommunity(peer), false),
      linkedCommunityId: track(() => getLinkedCommunityId(peer), undefined)
    };
    if(config.cacheTtlMs > 0) cache.set(key, value);
    return value;
  };

  return {
    isCommunity(peer) {
      return classify(peer).isCommunity;
    },
    isCollapsedCommunity(peer) {
      return classify(peer).isCollapsed;
    },
    getLinkedCommunityId(peer) {
      return classify(peer).linkedCommunityId;
    },
    canRemoveCommunityPeer(community, peer) {
      return !!track(() => canRemoveCommunityPeer(community, peer), false);
    },
    getCommunityAddMode(rights) {
      return track(() => getCommunityAddMode(rights), 'all');
    },
    isCommunityLinkedPeerJoined(peer, dialog) {
      return !!track(() => isCommunityLinkedPeerJoined(peer, dialog), false);
    },
    isCommunityAdminCandidate(...args) {
      return !!track(() => (isCommunityAdminCandidate as any)(...args), false);
    },
    getCachedClassification(peer) {
      return classify(peer);
    },
    clearCache() {
      cache.clear();
    },
    getStats() {
      return {calls, errors, lastError, cache: cache.stats()};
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
/* svc.peers — peer.utils                                                      */
/* -------------------------------------------------------------------------- */

export type PeersConfig = {cacheTtlMs: number; maxCacheEntries: number; enableDescribe: boolean};

export function normalizePeersConfig(config: Record<string, any> = {}): PeersConfig {
  return {
    cacheTtlMs: toInt(config.cacheTtlMs, 60 * 1000, 0, 60 * 60 * 1000),
    maxCacheEntries: toInt(config.maxCacheEntries, 256, 0, 4096),
    enableDescribe: toBoolean(config.enableDescribe, true)
  };
}

export function createPeersDomain(deps: DomainDeps): PeerUtilsService & {dispose(): void} {
  const config = normalizePeersConfig(deps.config);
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

  const describe = (peerId: any) => {
    if(!config.enableDescribe) return undefined;
    const key = String(peerId);
    const hit = cache.get(key);
    if(hit !== undefined) return hit;
    const value = {
      isAnyChat: track(() => isAnyChat(peerId), false),
      isUser: track(() => isUser(peerId), false),
      colorIndex: track(() => getPeerColorIndexById(peerId), 0),
      channelId: track(() => getPeerChannelId(peerId), undefined)
    };
    if(config.cacheTtlMs > 0) cache.set(key, value);
    return value;
  };

  return {
    getPeerId(peer) {
      return track(() => getPeerId(peer), undefined);
    },
    getPeerIdWithSelf(peer, myId) {
      return track(() => getPeerIdWithSelf(peer, myId), undefined);
    },
    getPeerChannelId(peer) {
      return track(() => getPeerChannelId(peer), undefined);
    },
    getPeerActiveUsernames(peer) {
      return track(() => getPeerActiveUsernames(peer), []) || [];
    },
    getPeerEditableUsername(peer) {
      return track(() => getPeerEditableUsername(peer), undefined);
    },
    getPeerPhoto(peer, ignored) {
      return track(() => getPeerPhoto(peer, ignored), undefined);
    },
    isAnyChat(peerId) {
      return !!track(() => isAnyChat(peerId), false);
    },
    isUser(peerId) {
      return !!track(() => isUser(peerId), false);
    },
    isCollectibleUsername(peer, username) {
      return !!track(() => isCollectibleUsername(peer, username), false);
    },
    isPeerRestricted(peer, skipSensitive, ignored) {
      return !!track(() => isPeerRestricted(peer, skipSensitive, ignored), false);
    },
    isSuspiciousPeer(peerId, peerSettings) {
      return !!track(() => isSuspiciousPeer(peerId, peerSettings), false);
    },
    getChatMigratedTo(chat) {
      return track(() => getChatMigratedTo(chat), undefined);
    },
    getPeerColorIndexById(peerId) {
      return track(() => getPeerColorIndexById(peerId), 0) || 0;
    },
    getFakeUserIdForJustName(name) {
      return track(() => getFakeUserIdForJustName(name), undefined);
    },
    getAutoDeleteUnavailablePeerIds() {
      return track(() => getAutoDeleteUnavailablePeerIds(), []) || [];
    },
    dialogColors: DialogColors,
    describe,
    getStats() {
      return {calls, errors, lastError, cache: cache.stats(), peersManager: !!getManager(deps.getRootScope, 'appPeersManager')};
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
/* svc.dialogs — dialog.utils                                                  */
/* -------------------------------------------------------------------------- */

export type DialogsConfig = {defaultSort: 'asc' | 'desc'; maxSortEntries: number};

export function normalizeDialogsConfig(config: Record<string, any> = {}): DialogsConfig {
  return {
    defaultSort: config.defaultSort === 'desc' ? 'desc' : 'asc',
    maxSortEntries: toInt(config.maxSortEntries, 1000, 1, 10000)
  };
}

export function createDialogsDomain(deps: DomainDeps): DialogUtilsService & {dispose(): void} {
  const config = normalizeDialogsConfig(deps.config);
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

  return {
    getDialogKey(dialog) {
      return track(() => getDialogKey(dialog), undefined);
    },
    getDialogIndex(dialog, indexKey?) {
      return track(() => getDialogIndex(dialog, indexKey), undefined);
    },
    getDialogIndexKey(localId?) {
      return track(() => getDialogIndexKey(localId), 'index_0');
    },
    getDialogThreadId(dialog) {
      return track(() => getDialogThreadId(dialog), undefined);
    },
    isDialog(dialog) {
      return !!track(() => isDialog(dialog), false);
    },
    isArchivedDialog(dialog) {
      return !!track(() => isArchivedDialog(dialog), false);
    },
    getFolderTabsOrder(order) {
      return track(() => getFolderTabsOrder(order), []) || [];
    },
    getFolderPinLimitType(limit) {
      return track(() => getFolderPinLimitType(limit), undefined);
    },
    movePinnedKey(order, key, above, below) {
      return track(() => movePinnedKey(order, key, above, below), undefined);
    },
    sortEntries(entries, keyOf) {
      if(!Array.isArray(entries)) return [];
      return track(() => {
        const decorated = entries.slice(0, config.maxSortEntries).map((entry, order) => ({
          entry,
          key: keyOf(entry),
          order
        }));
        decorated.sort((a, b) => {
          const left = a.key ?? 0;
          const right = b.key ?? 0;
          const cmp = left < right ? -1 : left > right ? 1 : 0;
          return (config.defaultSort === 'desc' ? -cmp : cmp) || a.order - b.order;
        });
        return decorated.map((item) => item.entry);
      }, []);
    },
    getStats() {
      return {calls, errors, lastError, chatsManager: !!getManager(deps.getRootScope, 'appChatsManager')};
    },
    isAvailable() {
      return true;
    },
    dispose() {}
  };
}

/* -------------------------------------------------------------------------- */
/* svc.users-util — user.utils                                                 */
/* -------------------------------------------------------------------------- */

export type UsersUtilConfig = {defaultSortMode: 'online' | 'name'; maxResults: number};

export function normalizeUsersUtilConfig(config: Record<string, any> = {}): UsersUtilConfig {
  return {
    defaultSortMode: config.defaultSortMode === 'name' ? 'name' : 'online',
    maxResults: toInt(config.maxResults, 200, 1, 2000)
  };
}

export function createUsersUtilDomain(deps: DomainDeps): UserUtilsService & {dispose(): void} {
  const config = normalizeUsersUtilConfig(deps.config);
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

  const getUser = (userId: any) => {
    const manager = getManager(deps.getRootScope, 'appUsersManager');
    const user = manager && safeCall(manager, 'getUser', [userId]);
    return user || {_: 'user', id: userId, first_name: '', last_name: '', pFlags: {}};
  };

  return {
    canSendToUser(user) {
      return !!track(() => canSendToUser(user), false);
    },
    getUserStatusForSort(status) {
      return track(() => getUserStatusForSort(status), 0);
    },
    sortContacts(contacts, mode) {
      if(!Array.isArray(contacts)) return [];
      const limited = contacts.slice(0, config.maxResults);
      const result = track(() => {
        const sortMode = mode || config.defaultSortMode;
        const result = sortContacts(limited, sortMode, (userId: any) => getUser(userId));
        return result?.peerIds;
      }, undefined as any);
      if(Array.isArray(result)) return result;
      // * fallback when peerIds are plain numbers without the PeerId prototype helpers
      const nameOf = (contact: any) => getUserSortName(contact?._ === 'user' ? contact : getUser(contact)).toLowerCase();
      return limited.slice().sort((a: any, b: any) => {
        const left = nameOf(a);
        const right = nameOf(b);
        return left < right ? -1 : left > right ? 1 : 0;
      });
    },
    getContactSection(contact) {
      return track(() => {
        const user = contact?._ === 'user' ? contact : getUser(contact);
        const key = getNameSortKey(getUserSortName(user));
        return getNameSortSection(key);
      }, NON_LETTER_SECTION);
    },
    filterContacts(contacts, query) {
      if(!Array.isArray(contacts)) return [];
      const normalized = String(query ?? '').trim().toLowerCase();
      if(!normalized) return contacts.slice(0, config.maxResults);
      return track(() => contacts.filter((contact: any) => {
        const user = contact?._ === 'user' ? contact : getUser(contact);
        const name = getUserSortName(user).toLowerCase();
        const username = String(user?.username ?? '').toLowerCase();
        return name.includes(normalized) || username.includes(normalized);
      }).slice(0, config.maxResults), []);
    },
    getStats() {
      return {calls, errors, lastError, usersManager: !!getManager(deps.getRootScope, 'appUsersManager'), cleanMemberTag: typeof cleanMemberTag === 'function'};
    },
    isAvailable() {
      return true;
    },
    dispose() {}
  };
}
